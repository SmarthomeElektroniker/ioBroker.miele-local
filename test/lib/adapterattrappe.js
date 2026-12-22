'use strict';

/*
 * main.js mit einer Attrappe von @iobroker/adapter-core laden - ohne Geraet, ohne Datenbank.
 */

const path = require('node:path');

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
    const hauptdatei = path.join(__dirname, '..', '..', 'main.js');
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

/**
 * @param {object} [config] Instanzeinstellungen
 * @returns {object} Adapter mit Speicher fuer Zustaende, Objekte und Logzeilen
 */
function attrappe(config = {}) {
    const a = adapterLaden()({});
    a.zustaende = {};
    a.objekte = {};
    a.zeilen = [];
    a.namespace = 'miele-local.0';
    a.config = { germanNames: true, ...config };
    a.devices = {};
    a.log = {};
    for (const stufe of ['debug', 'info', 'warn', 'error']) {
        a.log[stufe] = text => a.zeilen.push({ stufe, text });
    }
    a.getStateAsync = async id => a.zustaende[id] || null;
    a.setStateAsync = async (id, st) => {
        a.zustaende[id] = { ...st };
    };
    a.setStateChangedAsync = a.setStateAsync;
    a.getObjectAsync = async id => a.objekte[id] || null;
    a.extendObjectAsync = async (id, o) => {
        const alt = a.objekte[id] || {};
        a.objekte[id] = {
            ...alt,
            ...o,
            common: { ...alt.common, ...o.common },
            native: { ...alt.native, ...o.native },
        };
    };
    a.delObjectAsync = async id => {
        delete a.objekte[id];
    };
    a.setTimeout = (f, ms) => setTimeout(f, Math.min(ms, 1));
    a.clearTimeout = t => clearTimeout(t);
    a.setInterval = () => null;
    a.clearInterval = () => {};
    return a;
}

module.exports = { attrappe };
