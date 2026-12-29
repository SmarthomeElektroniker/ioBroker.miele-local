'use strict';

const { expect } = require('chai');
const { istMieleGeraetDienst } = require('../lib/discovery');

describe('mDNS-Filter für Nicht-Geräte-Dienste (lib/discovery)', () => {
    it('akzeptiert echte Miele-Geräte auf Port 80 und 443', () => {
        expect(
            istMieleGeraetDienst({
                techType: 'G7771',
                port: 80,
                txt: { group: '0123456789abcdef', devicetype: '7' },
            }),
        ).to.equal(true);
        expect(
            istMieleGeraetDienst({
                techType: 'WCR860',
                port: 443,
                txt: { group: '0123456789abcdef', devicetype: '1' },
            }),
        ).to.equal(true);
    });

    it('ignoriert SuperVision-Push-Empfänger anderer ioBroker-Instanzen', () => {
        expect(
            istMieleGeraetDienst({
                techType: 'ioBroker 000000000001',
                port: 18082,
                txt: { group: '0123456789abcdef' },
            }),
        ).to.equal(false);
        expect(
            istMieleGeraetDienst({
                techType: 'ioBroker 000000000001',
                port: 80,
                txt: {},
            }),
        ).to.equal(false);
    });

    it('ignoriert lokale Miele-Zeitdienste (type=TimeServer)', () => {
        expect(
            istMieleGeraetDienst({
                techType: 'MieleTimeServer',
                port: 8780,
                txt: { type: 'TimeServer' },
            }),
        ).to.equal(false);
        expect(
            istMieleGeraetDienst({
                techType: 'MieleTimeServer',
                port: 80,
                txt: { type: 'TimeServer' },
            }),
        ).to.equal(false);
    });
});
