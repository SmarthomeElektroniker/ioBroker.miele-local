'use strict';

/*
 * Kochfeld mit eingebautem Abzug (Issue #35, KMDA7876): die Luefterstufe aus /State.ExtendedState.
 * Aufbau (66 Byte, Stufe in Byte 62) nach den Mitschnitten in tiehfood/ha-miele-at-lan; hier nachgebaut.
 */

const { expect } = require('chai');
const { attrappe } = require('./lib/adapterattrappe');

const ID = '000111111111';

function extended(stufe, laenge = 66) {
    const b = Buffer.alloc(laenge);
    b[0] = 0x0d;
    if (laenge > 62) b[62] = stufe;
    return b.toString('hex').toUpperCase();
}

async function stufeNach(techType, ext, art = 27) {
    const a = attrappe({ allowControl: true });
    a.devices[ID] = { route: ID, deviceType: art, protocolVersion: 2, techType };
    await a.createDeviceTree(ID, techType, art, 2);
    await a.applyState(ID, { Status: 1, ExtendedState: ext });
    const id = `${ID}.state.ventilationStep`;
    expect(`${ID}.control.ventilationStep` in a.objekte, 'Kochfeld ist nie stellbar').to.equal(false);
    return id in a.objekte ? (a.zustaende[id] ? a.zustaende[id].val : 'leer') : 'kein Datenpunkt';
}

describe('Kochfeld mit Abzug (Issue #35)', () => {
    it('liest Aus, 1 bis 3 und Booster', async () => {
        for (const s of [0, 1, 2, 3, 4]) {
            expect(await stufeNach('KMDA7876', extended(s))).to.equal(s);
        }
    });

    it('auch mit Leerzeichen, Zusatz oder angehaengter Nummer im Modell', async () => {
        for (const t of ['KMDA 7876', 'KMDA7634-1 FL', 'kmda7876 000111111111']) {
            expect(await stufeNach(t, extended(2)), t).to.equal(2);
        }
    });

    it('unbekannter Wert oder andere Laenge: nichts schreiben', async () => {
        for (const e of [extended(255), extended(2, 62), extended(2, 67), '', undefined, 'zz'.repeat(66)]) {
            expect(await stufeNach('KMDA7876', e)).to.equal('leer');
        }
    });

    it('andere Kochfelder bekommen keinen Datenpunkt', async () => {
        for (const t of ['KM7678', 'KMDA9999', 'KMDA78761', '']) {
            expect(await stufeNach(t, extended(2)), t).to.equal('kein Datenpunkt');
        }
    });
});
