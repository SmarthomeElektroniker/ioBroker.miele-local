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
            "Please sign in again on the 'Login' tab with the account the appliance is paired with. " +
            'If that does not help, the internal clock of its Wi-Fi module may be wrong: disconnect the appliance ' +
            'from the power supply for a minute and give it a few minutes afterwards.'
        );
    }
    if (status !== 404) {
        return null;
    }
    const kopf = 'HTTP 404 - this usually means that the appliance does not know the GroupID from the settings. ';
    if (gruppe === 'fremd') {
        return (
            `${kopf}It announces a different household: please sign in again on the 'Login' tab with the Miele ` +
            'account the appliance is paired with - the result there says whether the household matches.'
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

/**
 * Ergebnis der Anmeldung fuer die Admin-Seite. Nennt nie eine GroupID.
 *
 * @param {object} e Ergebnis
 * @param {number} e.geraete Geraete, die Miele zum gewaehlten Haushalt nennt
 * @param {number} e.anzahl Haushalte im Konto
 * @param {boolean|null} e.passt siehe cloud.haushaltBestimmen
 * @param {number} e.imNetz Geraete im Netz, die einen Haushalt ansagen
 * @param {boolean} e.ausfall ein Miele-Server hat nicht geantwortet
 * @param {boolean} e.behalten die bisherigen Zugangsdaten passen und bleiben stehen
 * @param {boolean} [e.leer] Miele nennt in keinem Haushalt des Kontos ein Geraet
 * @param {string} [e.land] Land, mit dem angemeldet wurde
 * @returns {string} englischer Text
 */
function ergebnisText({ geraete, anzahl, passt, imNetz, ausfall, behalten, leer, land }) {
    if (passt === false) {
        const kopf =
            anzahl === 1
                ? 'The only household in this Miele account does not match'
                : `None of the ${anzahl} households in this Miele account matches`;
        let rat =
            'What to do: 1. If you have another Miele account, sign in with that one. 2. Otherwise set up the ' +
            'appliances again in the Miele app and then repeat this login.';
        if (ausfall) {
            rat =
                'One of the two Miele servers did not answer, so a household may be missing: please repeat the login ' +
                'later before you change anything on the appliances.';
        } else if (leer) {
            // Issue #36: Miele nannte zwei leere Haushalte, die App zeigte einen dritten mit drei Geraeten.
            rat =
                `Miele lists no appliance at all for this account (country "${land}"), so this is probably not the ` +
                'account your appliances are paired with. Miele keeps a separate account per country, even for the ' +
                "same email address: please check that the country on the 'Login' tab is the one set in the Miele " +
                'app and sign in again. Do not set up the appliances again before that.';
        }
        const gespeichert = behalten
            ? 'Nothing was saved: the GroupKey already stored fits your appliances.'
            : 'The GroupKey was saved, but these appliances will refuse it.';
        return `${kopf} the ${imNetz} appliance(s) found in your network. ${rat} ${gespeichert}`;
    }
    const auswahl = anzahl > 1 ? ` (1 of ${anzahl} households in this account)` : '';
    const satz = `${geraete} device(s) found in household${auswahl}. GroupKey saved.`;
    if (anzahl === 1) {
        return satz;
    }
    return passt
        ? `${satz} It matches the appliances in your network.`
        : `${satz} No appliance was found in your network to compare with - if your appliances refuse the ` +
              'request (HTTP 404), it is the wrong household.';
}

/**
 * Je Haushalt eine Protokollzeile: Server, Geraete, Schluessel, Vergleich mit dem Netz. Nennt nie eine GroupID.
 *
 * @param {Array<{groupId: string, geraete: number, schluessel: boolean, region: string}>} gemeldet aus cloud.alleHaushalte
 * @param {Array<string>} gruppenImNetz TXT "group" je gefundenem Geraet
 * @returns {string[]} englische Zeilen
 */
function haushaltZeilen(gemeldet, gruppenImNetz) {
    return gemeldet.map((h, i) => {
        const treffer = gruppenImNetz.filter(g => gruppeVergleichen(g, h.groupId) === 'gleich').length;
        const vergleich = gruppenImNetz.length
            ? `announced by ${treffer} of ${gruppenImNetz.length} appliance(s) in your network`
            : 'no appliance found in your network to compare with';
        const server = String(h.region).toUpperCase() === 'AS' ? 'AS' : 'EU';
        return (
            `household ${i + 1} of ${gemeldet.length}: server ${server}, ${h.geraete} device(s), ` +
            `${h.schluessel ? 'with' : 'WITHOUT'} GroupKey, ${vergleich}`
        );
    });
}

module.exports = { gruppeVergleichen, ablehnung, ergebnisText, haushaltZeilen };
