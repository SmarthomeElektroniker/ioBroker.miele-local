'use strict';

/*
 * MobileStart bei Geraeten ohne RemoteEnable (W2/T2, Trockner TE100CWP von Merlin123): aus RemoteStatus.IsActivated.
 */

const { expect } = require('chai');
const { attrappe } = require('./lib/adapterattrappe');

const ID = '000111111111';
const remote = IsActivated => ({ IsConfigured: true, IsActivated, CurrentControlSessionType: 'NONE' });

async function lesen(state, vorher) {
    const a = attrappe({ allowControl: true });
    a.devices[ID] = { route: ID, deviceType: 2, protocolVersion: 0 };
    if (vorher !== undefined) a.zustaende[`${ID}.state.mobileStart`] = { val: vorher };
    await a.applyState(ID, { Status: 3, ...state });
    const wert = sub => (a.zustaende[`${ID}.${sub}`] || {}).val;
    return { mobil: wert('state.mobileStart'), start: wert('control.canStart') };
}

describe('MobileStart aus RemoteStatus', () => {
    it('an und aus, ohne einen Start-Knopf anzubieten', async () => {
        expect(await lesen({ RemoteStatus: remote(true) })).to.deep.equal({ mobil: true, start: false });
        expect(await lesen({ RemoteStatus: remote(false) }, true)).to.deep.equal({ mobil: false, start: false });
    });

    it('RemoteEnable geht vor, auch wenn es RemoteStatus widerspricht', async () => {
        expect((await lesen({ RemoteEnable: [15, 0, 1], RemoteStatus: remote(false) }))).to.deep.equal({ mobil: true, start: true });
        expect((await lesen({ RemoteEnable: [15, 0, 0], RemoteStatus: remote(true) })).mobil).to.equal(false);
        expect((await lesen({ RemoteEnable: [15], RemoteStatus: remote(true) }, false)).mobil).to.equal(false);
    });

    it('nicht eindeutig: Datenpunkt bleibt unberuehrt', async () => {
        for (const v of [1, 'true', null, undefined]) {
            expect((await lesen({ RemoteStatus: remote(v) }, false)).mobil).to.equal(false);
        }
        for (const v of [null, 'x', [true], {}]) {
            expect((await lesen({ RemoteStatus: v })).mobil, JSON.stringify(v)).to.equal(undefined);
        }
    });
});
