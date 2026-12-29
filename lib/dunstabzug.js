'use strict';

/*
 * Dunstabzug: Licht und Luefterstufe (Issue #40, DA 3598 mit Modul EK039W).
 *
 * Hauben mit ProtocolVersion 2 beantworten jede DOP2-Adresse mit HTTP 404 - auch 2/1583, ueber die
 * der Adapter sonst Befehle schickt. Sie verstehen das aeltere Dop1: ein signierter
 * POST Devices/<Route>/DOP/ mit {"Request": "<Objekt><Art>00<Daten>"}, Art 02 = schreiben.
 *
 * QUELLE. Aufbau und Wirkung sind nicht selbst gemessen, sondern gelesen: ha-miele-at-lan (MIT),
 * PR #32 (gemessen an einem EK039W) und Issue #131 (Mitschnitt einer DA 2668, Anfrage samt Antwort).
 * Hier nach diesen Fakten neu geschrieben.
 *
 *   Luefter  Objekt 8E01, 4 Byte: 00, FF (alle Luefter), Stufe, 00. Stufe 0 = aus, 1-3, 4 = Booster.
 *   Licht    Objekt 1400, 13 Byte: 02 (Aufbau), 01 (Kochfeldlicht), Betriebsart (04 an, 00 aus),
 *            6 Byte Farbe = 0, 2 Byte Warmweiss (FFFF an, 0000 aus), 2 Byte Kaltweiss = 0.
 *   Rueckfall fuer das Licht: PUT State {"Light":1|2}.
 *
 * SICHERUNGEN. Nur Geraeteart 18 UND ProtocolVersion 2 (hatDop1) - alle anderen Geraete gehen den
 * bisherigen Weg. Die Steuerung muss in der Instanz erlaubt sein (lib/befehle.js). Ob ein Befehl
 * gewirkt hat, sagt nicht der HTTP-Status, sondern das nachgelesene /State. Es wird nichts wiederholt.
 */

const objdef = require('./objects');

/** Miele-Geraeteart Dunstabzug. */
const DUNSTABZUG = 18;
/** Hoechste Stufe, die gesetzt wird. 5 (zweiter Booster) wird nur gemeldet: das Setzen ist unbelegt. */
const STUFE_MAX = 4;
/** Der Motor braucht laut Quelle rund 4 s, das Licht ueber /State rund 5 s. */
const NACHLESEN = { versuche: 5, abstandMs: 2000 };

/**
 * Nimmt dieses Geraet die Dop1-Befehle fuer Hauben an?
 *
 * @param {number|string|null|undefined} deviceType Geraeteart aus Ident
 * @param {number|string|null|undefined} protocolVersion ProtocolVersion aus Ident
 * @returns {boolean} true nur fuer Hauben der aelteren Generation
 */
function hatDop1(deviceType, protocolVersion) {
    return Number(deviceType) === DUNSTABZUG && Number(protocolVersion) === 2;
}

/**
 * @param {string} objekt Dop1-Objekt, vier Hex-Stellen
 * @param {number[]} daten Datenbytes
 * @returns {string} JSON-Rumpf zum Schreiben
 */
function rumpf(objekt, daten) {
    return JSON.stringify({ Request: `${objekt}0200${Buffer.from(daten).toString('hex').toUpperCase()}` });
}

/**
 * @param {number} stufe 0 bis STUFE_MAX
 * @returns {string} JSON-Rumpf
 */
function luefterRumpf(stufe) {
    if (!Number.isInteger(stufe) || stufe < 0 || stufe > STUFE_MAX) {
        throw new RangeError(`fan level must be a whole number from 0 to ${STUFE_MAX}`);
    }
    return rumpf('8E01', [0x00, 0xff, stufe, 0x00]);
}

/**
 * @param {boolean} an Licht einschalten?
 * @returns {string} JSON-Rumpf
 */
function lichtRumpf(an) {
    const voll = an ? 0xff : 0x00;
    return rumpf('1400', [0x02, 0x01, an ? 0x04 : 0x00, 0, 0, 0, 0, 0, 0, voll, voll, 0, 0]);
}

/**
 * Licht oder Luefterstufe setzen und nachlesen, ob es gewirkt hat.
 *
 * @param api Geraete-Client (anfrage, getState)
 * @param {string} route Seriennummer des Geraets
 * @param {{licht?: boolean, stufe?: number}} ziel genau eines von beiden
 * @param {{log: {debug: (m: string) => void}, warten: (ms: number) => Promise<void>, name?: string}} opt Umgebung
 * @returns {Promise<{ok: boolean, weg: string, status: number|null, text: string}>} ok = Ziel im /State nachgelesen
 */
async function schalten(api, route, ziel, { log, warten, name = 'hood' }) {
    const licht = typeof ziel.licht === 'boolean';
    const was = licht ? `light ${ziel.licht ? 'on' : 'off'}` : `fan level ${ziel.stufe}`;
    const dop1 = licht ? lichtRumpf(!!ziel.licht) : luefterRumpf(Number(ziel.stufe));
    let zuletzt = null;

    const amZiel = async () => {
        try {
            zuletzt = await api.getState(route);
        } catch (e) {
            log.debug(`${name}: ${was} - State not readable: ${e.message}`);
            return false;
        }
        return licht
            ? !!zuletzt && zuletzt.Light === (ziel.licht ? 1 : 2)
            : !!zuletzt && zuletzt.VentilationStep === ziel.stufe;
    };
    const senden = async (method, pfad, body) => {
        try {
            const r = await api.anfrage(method, `Devices/${route}/${pfad}`, body);
            const antwort = r.body && r.body.length ? r.body.toString('utf8').trim() : '(empty)';
            log.debug(`${name}: ${was} - ${method} ${pfad} ${body} -> HTTP ${r.status}, response ${antwort}`);
            return r.status;
        } catch (e) {
            log.debug(`${name}: ${was} - ${method} ${pfad} ${body} -> ${e.message}`);
            return null;
        }
    };
    const nachgelesen = async () => {
        for (let i = 0; i < NACHLESEN.versuche; i++) {
            await warten(NACHLESEN.abstandMs);
            if (await amZiel()) {
                return true;
            }
        }
        return false;
    };

    // Schon so eingestellt: nichts senden (die Haube beantwortet das laut Quelle mit HTTP 400).
    if (await amZiel()) {
        return { ok: true, weg: 'none', status: 200, text: `nothing sent, the hood already reports ${was}` };
    }

    let weg = 'Dop1';
    let status = await senden('POST', 'DOP/', dop1);
    let angenommen = status === 200 || status === 204;
    // Ohne Antwort kann der Befehl trotzdem angekommen sein - dann nur nachlesen, nichts hinterherschicken.
    if (licht && !angenommen && status !== null) {
        weg = 'State';
        status = await senden('PUT', 'State', JSON.stringify({ Light: ziel.licht ? 1 : 2 }));
        angenommen = status === 200 || status === 204;
    }
    if ((angenommen || status === null) && (await nachgelesen())) {
        return { ok: true, weg, status, text: `done via ${weg}${status === null ? '' : ` (HTTP ${status})`}` };
    }
    let text = `the hood refused the command (HTTP ${status})`;
    if (angenommen) {
        text = `accepted via ${weg} (HTTP ${status}), but the hood does not report ${was}`;
    } else if (status === null) {
        text = 'no answer from the hood (timeout or connection error)';
    }
    const fern = zuletzt && Array.isArray(zuletzt.RemoteEnable) ? zuletzt.RemoteEnable[0] : null;
    if (fern === 0) {
        text += ' - it reports remote control as off, please switch it on at its panel first';
    }
    return { ok: false, weg, status, text };
}

/*
 * Kochfelder mit eingebautem Abzug (Issue #35, KMDA7876). Ihre Stufe steht in /State.ExtendedState, Byte 62
 * von 66 - gelesen in ha-miele-at-lan (MIT), dort an KMDA7876 und KMDA7634 (EK039W 02.80) fuer Aus, 1, 2, 3 und
 * Booster mitgeschnitten. Nur diese beiden Modelle und genau diese Laenge, alles andere bleibt unbekannt.
 * Nur lesen: Geschaltet wird ein Kochfeld nie (befehle.KOCHFELD_ARTEN).
 */
const KOCHFELD_MIT_ABZUG = /^KMDA(7634|7876)(?!\d)/;
const KMDA_LAENGE = 66;
const KMDA_STUFE = 62;

/**
 * Ist das ein Kochfeld, dessen Abzugsstufe der Adapter lesen kann?
 *
 * @param {unknown} techType Modell aus Ident
 * @returns {boolean} true fuer die beiden belegten Modelle
 */
function istKochfeldMitAbzug(techType) {
    return KOCHFELD_MIT_ABZUG.test(objdef.modellKurz(techType).replace(/\s+/g, '').toUpperCase());
}

/**
 * /State eines Kochfelds mit Abzug um VentilationStep ergaenzen; alle anderen bleiben unveraendert.
 *
 * @param {Record<string, unknown>} state Antwort von /State
 * @param {unknown} techType Modell aus Ident
 * @returns {Record<string, unknown>} dieselbe Antwort oder eine ergaenzte Kopie
 */
function abzugErgaenzen(state, techType) {
    if (!istKochfeldMitAbzug(techType)) {
        return state;
    }
    const hex = String(state.ExtendedState || '').trim();
    if (hex.length !== KMDA_LAENGE * 2 || !/^[0-9a-f]+$/i.test(hex)) {
        return state;
    }
    const stufe = parseInt(hex.slice(KMDA_STUFE * 2, KMDA_STUFE * 2 + 2), 16);
    return stufe <= 4 ? { ...state, VentilationStep: stufe } : state;
}

module.exports = {
    istKochfeldMitAbzug,
    abzugErgaenzen,
    DUNSTABZUG,
    STUFE_MAX,
    hatDop1,
    luefterRumpf,
    lichtRumpf,
    schalten,
};
