'use strict';

/*
 * Keine volle Seriennummer in info-, warn- und error-Zeilen (0.7.3, Nutzerentscheid 06.12.2026).
 *
 * Anlass: Merlin123 hat im Forum ein Log gepostet, in dem die volle Seriennummer seines
 * Trockners stand. Datenpunkt-IDs bleiben vollstaendig; im Log steht nur "…" plus die letzten
 * vier Stellen. debug ist ausgenommen (dort nutzen die Zeilen ohnehin kennung()).
 */

const { expect } = require('chai');
const fs = require('node:fs');
const path = require('node:path');
const objdef = require('../lib/objects');

const SERIE = '000203331746';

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

describe('serienKuerzen', () => {
    it('kürzt bekannte Seriennummern, 12-stellige Folgen und Fabrikationsnummern', () => {
        expect(objdef.serienKuerzen(`${SERIE}: leaf scan running`, [SERIE])).to.equal('…1746: leaf scan running');
        expect(objdef.serienKuerzen('Cycle recorded (000144444444): Cottons')).to.equal(
            'Cycle recorded (…4444): Cottons',
        );
        expect(objdef.serienKuerzen('TechType TE100CWP 13057800000212345678')).to.equal('TechType TE100CWP …5678');
        expect(objdef.serienKuerzen('could not move miele-local.0.000144444444.sammlung to x')).to.equal(
            'could not move miele-local.0.…4444.sammlung to x',
        );
        // kuerzere bekannte Seriennummer (anderes Format)
        expect(objdef.serienKuerzen('device 12345678 failed', ['12345678'])).to.equal('device …5678 failed');
    });

    it('lässt Zeitstempel, IPs, Ports und kurze Zahlen stehen', () => {
        const t = 'at 1796573981000 from 192.0.2.11:18082 after 600000 ms, 2/6195 HTTP 404';
        expect(objdef.serienKuerzen(t)).to.equal(t);
        expect(objdef.serienKuerzen('…1746 bleibt')).to.equal('…1746 bleibt');
    });
});

describe('Log-Schutz im Adapter', () => {
    it('info/warn/error ohne volle Seriennummer, debug unverändert, nur einmal eingehängt', () => {
        const a = adapterLaden()({});
        const zeilen = [];
        a.devices = { [SERIE]: { deviceType: 2, techType: 'TE100CWP 13057800000212345678' } };
        a.log = {
            debug: t => zeilen.push(['debug', t]),
            info: t => zeilen.push(['info', t]),
            warn: t => zeilen.push(['warn', t]),
            error: t => zeilen.push(['error', t]),
        };
        a.logSchuetzen();
        a.logSchuetzen();
        a.log.info(`${SERIE} (192.0.2.11) reachable again`);
        a.log.warn(`Enrollment for ${SERIE} failed: GET /Devices/${SERIE}/State timeout`);
        a.log.error(`${a.kennung(SERIE)}: record could not be added`);
        a.log.debug(`raw ${SERIE}`);
        expect(zeilen).to.deep.equal([
            ['info', '…1746 (192.0.2.11) reachable again'],
            ['warn', 'Enrollment for …1746 failed: GET /Devices/…1746/State timeout'],
            ['error', 'TE100CWP …1746: record could not be added'],
            ['debug', `raw ${SERIE}`],
        ]);
    });

    it('main.js: keine info/warn/error-Zeile setzt deviceId ungekürzt ein', () => {
        const quelle = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
        const roh = [];
        const re = /log\.(info|warn|error)\(/g;
        let m;
        while ((m = re.exec(quelle))) {
            let tiefe = 1;
            let j = m.index + m[0].length;
            while (tiefe && j < quelle.length) {
                tiefe += quelle[j] === '(' ? 1 : quelle[j] === ')' ? -1 : 0;
                j++;
            }
            const aufruf = quelle.slice(m.index, j);
            if (/\$\{(deviceId|geraet)\}/.test(aufruf)) {
                roh.push(aufruf.split('\n')[0]);
            }
        }
        expect(roh).to.deep.equal([]);
    });

    it('onReady hängt den Schutz als Erstes ein', () => {
        const quelle = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
        expect(quelle).to.match(/async onReady\(\) \{\r?\n\s+this\.logSchuetzen\(\);/);
    });
});
