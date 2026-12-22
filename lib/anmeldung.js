'use strict';

/*
 * Warum lehnt ein Geraet die signierte Anfrage ab? (Issue #36)
 *
 * Am 22.12.2026 an drei eigenen Geraeten gelesen (WCR860 und G5840 mit EK037 04.05, H2469BP mit EK057
 * 08.37), jeweils GET /Devices/:
 *   fremde GroupID                       -> 404
 *   richtige GroupID, falscher GroupKey  -> 403
 * Ein 404 heisst hier also nicht "Adresse falsch", sondern "diesen Haushalt kenne ich nicht".
 *
 * Die Texte nennen nie eine GroupID oder einen GroupKey - Logs landen in Foren.
 */

/**
 * mDNS-Ansage (TXT "group") mit der eingestellten GroupID vergleichen.
 *
 * @param {string|undefined|null} angesagt group aus dem mDNS-TXT
 * @param {string} eigene GroupID aus den Einstellungen
 * @returns {'gleich'|'fremd'|'fehlt'} Ergebnis
 */
function gruppeVergleichen(angesagt, eigene) {
    const a = String(angesagt || '').trim();
    if (!a) {
        return 'fehlt';
    }
    return a.toUpperCase() === String(eigene || '').toUpperCase() ? 'gleich' : 'fremd';
}

/**
 * Erklaerung zu einer abgelehnten Anfrage.
 *
 * @param {number|undefined} status HTTP-Status von GET /Devices/
 * @param {'gleich'|'fremd'|'fehlt'} [gruppe] mDNS-Vergleich; ohne Angabe wurde das Geraet dort nicht gesehen
 * @returns {string|null} englischer Text oder null, wenn es keine Ablehnung ist
 */
function ablehnung(status, gruppe) {
    if (status === 403) {
        return (
            'HTTP 403 - the appliance knows the GroupID but not the GroupKey. ' +
            "Please sign in again on the 'Login' tab with the account the appliance is paired with."
        );
    }
    if (status !== 404) {
        return null;
    }
    const kopf = 'HTTP 404 - this usually means that the appliance does not know the GroupID from the settings. ';
    if (gruppe === 'fremd') {
        return (
            `${kopf}It announces a different household: please sign in again with the Miele account ` +
            'the appliance is paired with.'
        );
    }
    if (gruppe === 'gleich') {
        return (
            `${kopf}It does announce the same household, though: please disconnect it from the power supply ` +
            'for a minute and, if that does not help, set up its Wi-Fi connection again in the Miele app.'
        );
    }
    if (gruppe === 'fehlt') {
        return (
            `${kopf}It announces no household at all: please check in the Miele app that it is fully set up ` +
            'and online, then sign in again.'
        );
    }
    return (
        `${kopf}Please check in the Miele app that it belongs to the same account and household, ` +
        'then sign in again.'
    );
}

module.exports = { gruppeVergleichen, ablehnung };
