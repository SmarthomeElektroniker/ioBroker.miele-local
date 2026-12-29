'use strict';

/*
 * multicast-dns durch feste Ansagen ersetzen - es geht nichts ins Netz.
 */

const { EventEmitter } = require('node:events');

const DIENST = '_mieleathome._tcp.local';

/**
 * @param {Array<{name: string, port?: number, ip: string, txt?: Record<string, string>}>} dienste Ansagen; ohne port kein SRV
 * @returns {() => void} stellt den alten Zustand wieder her
 */
function mdnsErsetzen(dienste) {
    const pfad = require.resolve('multicast-dns');
    const vorher = require.cache[pfad];
    const answers = dienste.flatMap(({ name, port, ip, txt = {} }) => {
        const voll = `${name}.${DIENST}`;
        const host = `Miele-${ip.replace(/\./g, '')}.local`;
        const eintraege = [
            { name: DIENST, type: 'PTR', data: voll },
            { name: voll, type: 'TXT', data: Object.entries(txt).map(([k, v]) => Buffer.from(`${k}=${v}`)) },
            { name: host, type: 'A', data: ip },
        ];
        return port ? [...eintraege, { name: voll, type: 'SRV', data: { port, target: host } }] : eintraege;
    });
    const attrappe = () => {
        const m = new EventEmitter();
        m.query = () => m.emit('response', { answers });
        m.destroy = () => {};
        return m;
    };
    require.cache[pfad] = { id: pfad, filename: pfad, loaded: true, exports: attrappe };
    return () => {
        if (vorher) {
            require.cache[pfad] = vorher;
        } else {
            delete require.cache[pfad];
        }
    };
}

module.exports = { mdnsErsetzen };
