'use strict';

/*
 * Dunstabzug (Issue #40): Licht und Luefterstufe ueber Dop1, ueber den ganzen Weg ab onStateChange.
 * Die Haube ist nachgebaut; die erwarteten Luefter-Anfragen stehen woertlich im Mitschnitt einer DA 2668
 * (tiehfood/ha-miele-at-lan, Issue #131).
 */

const { expect } = require('chai');
const { attrappe } = require('./lib/adapterattrappe');
const haube = require('../lib/dunstabzug');

const ID = '000111111111';

/** @param {{status?: number|null, state?: object, folgt?: boolean, put?: number}} o Verhalten der Haube */
function aufbau({ status = 200, state = {}, folgt = true, put = 204, art = 18, pv = 2, erlaubt = true } = {}) {
    const a = attrappe({ allowControl: erlaubt });
    const st = { Status: 5, Light: 2, VentilationStep: 0, RemoteEnable: [9, 0, 0], ...state };
    const gesendet = [];
    const wirken = body => {
        const { Request: r, Light } = JSON.parse(body);
        if (r && r.startsWith('8E01')) st.VentilationStep = parseInt(r.slice(12, 14), 16);
        if (r && r.startsWith('1400')) st.Light = r.slice(12, 14) === '04' ? 1 : 2;
        if (Light) st.Light = Light;
    };
    const api = {
        getState: async () => ({ ...st }),
        anfrage: async (method, resource, body) => {
            gesendet.push(`${method} ${resource.replace(`Devices/${ID}/`, '')} ${body}`);
            const s = method === 'POST' ? status : put;
            if (folgt && (s === null || s < 300)) wirken(body);
            if (s === null) throw new Error('Timeout');
            return { status: s, body: Buffer.from('{"Response":"8E011201"}') };
        },
        put: async resource => (gesendet.push(`DOP2 ${resource}`), 404),
    };
    a.devices[ID] = { route: ID, deviceType: art, protocolVersion: pv, api };
    a.pollAll = async () => {};
    a.schedulePoll = () => {};
    a.objekte[`miele-local.0.${ID}.control.lightOn`] = { native: { opcode: 0x0d } };
    const befehl = async (sub, val) => {
        const id = `miele-local.0.${ID}.control.${sub}`;
        await a.onStateChange(id, { val, ack: false });
        return a.zustaende[id];
    };
    return { a, st, gesendet, befehl };
}

describe('Dunstabzug (Issue #40)', () => {
    it('Anfragen wie im Mitschnitt', () => {
        expect(JSON.parse(haube.luefterRumpf(2)).Request).to.equal('8E01020000FF0200');
        expect(JSON.parse(haube.luefterRumpf(0)).Request).to.equal('8E01020000FF0000');
        expect(JSON.parse(haube.lichtRumpf(true)).Request).to.equal('14000200020104000000000000FFFF0000');
        expect(JSON.parse(haube.lichtRumpf(false)).Request).to.equal('14000200020100000000000000' + '00000000');
        expect(() => haube.luefterRumpf(5)).to.throw(RangeError);
    });

    it('Luefterstufe setzen: eine Anfrage, danach steht die gemeldete Stufe mit ack da', async () => {
        const { gesendet, befehl } = aufbau();
        expect(await befehl('ventilationStep', 3)).to.deep.include({ val: 3, ack: true });
        expect(gesendet).to.deep.equal(['POST DOP/ {"Request":"8E01020000FF0300"}']);
    });

    it('Stufe 0 schaltet aus und geht nicht als "nichts zu tun" unter', async () => {
        const { st, befehl } = aufbau({ state: { VentilationStep: 2 } });
        expect(await befehl('ventilationStep', 0)).to.deep.include({ val: 0, ack: true });
        expect(st.VentilationStep).to.equal(0);
    });

    it('Licht ein: ohne DOP2, bestaetigt mit false', async () => {
        const { st, gesendet, befehl } = aufbau();
        expect(await befehl('lightOn', true)).to.deep.include({ val: false, ack: true, c: 'done via Dop1 (HTTP 200)' });
        expect(st.Light).to.equal(1);
        expect(gesendet).to.have.length(1);
    });

    it('Dop1 abgelehnt: Licht einmal ueber /State, der Luefter nicht', async () => {
        const l = aufbau({ status: 404 });
        expect((await l.befehl('lightOn', true)).c).to.equal('done via State (HTTP 204)');
        expect(l.gesendet[1]).to.equal('PUT State {"Light":1}');
        const v = aufbau({ status: 404 });
        expect(await v.befehl('ventilationStep', 1)).to.include({ val: 0, ack: true, q: 0x44 });
        expect(v.gesendet).to.have.length(1);
    });

    it('angenommen, aber ohne Wirkung: kein Erfolg', async () => {
        const { befehl } = aufbau({ folgt: false });
        const r = await befehl('ventilationStep', 2);
        expect(r).to.include({ val: 0, q: 0x44 });
        expect(r.c).to.match(/does not report fan level 2/);
    });

    it('Zeitueberschreitung: nur nachlesen, nichts nachschicken', async () => {
        const { gesendet, befehl } = aufbau({ status: null });
        expect((await befehl('lightOn', true)).q).to.equal(undefined);
        expect(gesendet).to.have.length(1);
    });

    it('Fernsteuerung aus (RemoteEnable 0): der Grund steht im Kommentar', async () => {
        const { befehl } = aufbau({ status: 404, put: 400, state: { RemoteEnable: [0, 0, 0] } });
        expect((await befehl('lightOn', true)).c).to.match(/remote control as off/);
    });

    it('schon eingestellt: nichts senden', async () => {
        const { gesendet, befehl } = aufbau({ state: { VentilationStep: 2 } });
        expect((await befehl('ventilationStep', 2)).val).to.equal(2);
        expect(gesendet).to.deep.equal([]);
    });

    it('unzulaessige Werte und gesperrte Steuerung: nichts senden', async () => {
        for (const wert of [5, -1, 1.5, '2', true, null]) {
            const { gesendet, befehl } = aufbau();
            expect((await befehl('ventilationStep', wert)).q, String(wert)).to.equal(0x11);
            expect(gesendet).to.deep.equal([]);
        }
        const { gesendet, befehl } = aufbau({ erlaubt: false });
        expect((await befehl('ventilationStep', 1)).c).to.match(/disabled/);
        await befehl('lightOn', true);
        expect(gesendet).to.deep.equal([]);
    });

    it('andere Geraete: Licht wie bisher ueber DOP2, nie Dop1; Luefterstufe abgelehnt', async () => {
        for (const [art, pv] of [[12, 2], [12, 4], [17, 2], [18, 4], [18, null]]) {
            const { gesendet, befehl } = aufbau({ art, pv });
            await befehl('lightOn', true);
            await befehl('ventilationStep', 1);
            expect(gesendet, `${art}/${pv}`).to.deep.equal([`DOP2 Devices/${ID}/DOP2/2/1583?idx1=0&idx2=0`]);
        }
    });

    it('Objekte: Stufe nur beim Dunstabzug, Stellwert nur mit ProtocolVersion 2 und erlaubter Steuerung', async () => {
        for (const [art, pv, erlaubt, lesen, setzen] of [
            [18, 2, true, true, true],
            [18, 4, true, true, false],
            [18, 2, false, true, false],
            [12, 2, true, false, false],
        ]) {
            const { a } = aufbau({ erlaubt });
            await a.createDeviceTree(ID, 'X', art, pv);
            expect(`${ID}.state.ventilationStep` in a.objekte, `lesen ${art}/${pv}`).to.equal(lesen);
            expect(`${ID}.control.ventilationStep` in a.objekte, `setzen ${art}/${pv}`).to.equal(setzen);
        }
    });

    it('die gemeldete Stufe landet in state und control', async () => {
        const { a } = aufbau();
        await a.applyState(ID, { Status: 5, VentilationStep: 4 });
        expect(a.zustaende[`${ID}.state.ventilationStep`].val).to.equal(4);
        expect(a.zustaende[`${ID}.control.ventilationStep`]).to.deep.include({ val: 4, ack: true });
    });
});
