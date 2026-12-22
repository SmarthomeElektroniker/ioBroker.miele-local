'use strict';

/*
 * Polaritaet von SignalDoor.
 *
 * Bei den eigenen Geraeten heisst true "Tuer offen". Der Trockner TE100CWP (Merlin123, Logs vom 04. und
 * 19.12.2026) meldet es umgekehrt: true waehrend des ganzen Laufs, false nach dem Oeffnen.
 *
 * Ein Trockner laeuft nicht mit offener Tuer (Oeffnen haelt ihn an, Status 6). Meldet er im Betrieb
 * (Status 5) dreimal nacheinander true, ist das Signal umgekehrt. Nur fuer Trockner: Bei Backoefen,
 * Kuehlgeraeten usw. darf die Tuer im Betrieb offen sein, und fuer andere Arten liegt nichts vor.
 */

const TROCKNER = 2;
const IN_BETRIEB = 5;
/** So viele gleiche Antworten in Folge, damit ein Uebergangswert nichts kippt. */
const NOETIG = 3;

/**
 * Eine /State-Antwort auswerten.
 *
 * @param {{umgekehrt: boolean, reihe: number}|null|undefined} stand bisheriger Stand
 * @param {number|null} deviceType Geraeteart
 * @param {{Status?: number, SignalDoor?: boolean}} state Antwort von /State
 * @returns {{umgekehrt: boolean, reihe: number}} neuer Stand; reihe = widersprechende Antworten in Folge
 */
function lernen(stand, deviceType, state) {
    const bisher = stand || { umgekehrt: false, reihe: 0 };
    if (deviceType !== TROCKNER || state.Status !== IN_BETRIEB || typeof state.SignalDoor !== 'boolean') {
        return bisher;
    }
    if (state.SignalDoor === bisher.umgekehrt) {
        return { umgekehrt: bisher.umgekehrt, reihe: 0 };
    }
    const reihe = bisher.reihe + 1;
    return reihe >= NOETIG ? { umgekehrt: !bisher.umgekehrt, reihe: 0 } : { umgekehrt: bisher.umgekehrt, reihe };
}

module.exports = { TROCKNER, lernen };
