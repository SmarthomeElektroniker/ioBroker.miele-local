'use strict';

/*
 * Protokoll-Kennung ohne Seriennummer und /State-Diagnosezeile (Feldbericht 30.11.2026).
 *
 * Ein Trockner TE100CWP (protocolVersion 0, ohne XKM-Angaben) meldet in TechType das Modell,
 * gefolgt von Leerzeichen und der Fabrikationsnummer. kennung() schrieb sie damit ins Debug-Log.
 */

const { expect } = require('chai');
const objdef = require('../lib/objects');

describe('modellKurz', () => {
    it('schneidet eine angehaengte Fabrikationsnummer ab', () => {
        expect(objdef.modellKurz('TE100CWP       13057800000212345678')).to.equal('TE100CWP');
        expect(objdef.modellKurz('TE100CWP 000212345678')).to.equal('TE100CWP');
    });

    it('laesst normale Modellnamen unveraendert', () => {
        expect(objdef.modellKurz('WCR860')).to.equal('WCR860');
        expect(objdef.modellKurz('H2469BP')).to.equal('H2469BP');
        expect(objdef.modellKurz('WCR860 WPS')).to.equal('WCR860 WPS');
        expect(objdef.modellKurz('  G5840  ')).to.equal('G5840');
    });

    it('leer bei fehlendem Wert', () => {
        expect(objdef.modellKurz(undefined)).to.equal('');
        expect(objdef.modellKurz(null)).to.equal('');
        expect(objdef.modellKurz('')).to.equal('');
        expect(objdef.modellKurz('13057800000212345678')).to.equal('');
    });
});

describe('stateDiagnose', () => {
    it('gibt /State ohne ExtendedState als JSON aus', () => {
        const roh = { Status: 5, RemainingTime: [1, 12], ElapsedTime: [0, 0], ExtendedState: 'AB'.repeat(40) };
        const text = objdef.stateDiagnose(roh);
        expect(JSON.parse(text)).to.deep.equal({ Status: 5, RemainingTime: [1, 12], ElapsedTime: [0, 0] });
        expect(roh.ExtendedState).to.have.length(80); // Original unangetastet
    });

    it('leer bei fehlender Antwort', () => {
        expect(objdef.stateDiagnose(null)).to.equal('');
        expect(objdef.stateDiagnose(undefined)).to.equal('');
    });
});

describe('Seriennummer im info-Log gekürzt (0.7.3)', () => {
    it('serieKurz: nur die letzten vier Stellen', () => {
        expect(objdef.serieKurz('000203331746')).to.equal('…1746');
        expect(objdef.serieKurz(null)).to.equal('…');
    });

    it('"Device detected" nennt Modell und …1234, nicht die volle Nummer', () => {
        const zeile = objdef.erkanntText({
            kategorie: 'Trockner',
            techType: 'TE100CWP 000212345678',
            deviceId: '000144444444',
            ip: '192.0.2.11',
        });
        expect(zeile).to.equal('Device detected: Trockner - TE100CWP (…4444) @ 192.0.2.11');
        expect(zeile).not.to.include('000144444444');
        expect(zeile).not.to.include('000212345678');
    });

    it('ohne Kategorie und TechType', () => {
        expect(objdef.erkanntText({ techType: '', deviceId: '000155555555', ip: '192.0.2.12' })).to.equal(
            'Device detected: unknown (…5555) @ 192.0.2.12',
        );
    });
});
