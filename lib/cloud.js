'use strict';

/**
 * Miele MAP/Gigya-OAuth (PKCE) + Haushalts-GroupKey-Abruf.
 *
 * Ablauf ohne lokale Neu-Provisionierung (die Miele-App bleibt gekoppelt):
 *   1) build_authorize_url() → Nutzer öffnet URL im Browser, meldet sich an.
 *   2) Browser wird auf  miele://oauth2-code/?code=...&state=...  umgeleitet
 *      (blockiert) → Nutzer kopiert diese URL zurück.
 *   3) exchangeCode() tauscht code → {access_token, refresh_token}.
 *   4) fetchHouseholds() holt je Haushalt {groupId, groupKey, devices} von
 *      rest-<region>.domestic.miele-iot.com/V2/GroupKeyId/.
 */

const crypto = require('node:crypto');
const https = require('node:https');
const { URL, URLSearchParams } = require('node:url');

// Länderspezifische MAP-Consumer-client_ids (aus offizieller Android-APK).
const CONSUMER_CLIENT_IDS = {
    at: 'wNv9HJ3ZcFKH4bxvz0LExQuw',
    ch: 'V52nWiniHyVotglJKplSXnX8',
    cz: 'npoAzuJP6okjvJ0NqUq9i5Rv',
    de: 'UJgKOxacIul2BcPJAzrQE6p0',
    dk: 'xWgykqRQSa9THqOXWfzZbxsH',
    es: 'D0Q4NPBR9dwP2EjX4E0_CtHE',
    fr: 'SOiiE3R4tSD0VxYYBvB8Pi_J',
    gb: 'WigtLzKGJE1Wg6yeZUECV8-P',
    hr: 'HD4OUUQYAw_5DtVFSe4-rYzR',
    hu: '2mm2yscHPGJ4tJCVjd6mp-to',
    it: 'ARQyaYB0ZxLxJ1SJcjJgctuV',
    nl: '7ItTbQXQ1wthDOue9jvBQ7Iz',
    pl: 'jWbgLScpvIuqjUoYvf1jS-Is',
    pt: '5ZVD-CuJvpG4YpCO9pQhtrGQ',
    se: '3Mm7m1gD1eU_sUh8yxmShL6S',
    si: 'UTyhG21RchpI8FPbNeb1vFg1',
    sk: 'pGeafLwcC1_BCLr8DRTCVxSt',
    us: 'HpsWh2gzgKqRBduPpkZ4Yui9',
};
const REDIRECT_URI = 'miele://oauth2-code/';
const OAUTH_SCOPE = 'openid mcs bpdata zuora'; // `mcs` ist Pflicht für /V2/GroupKeyId/
const REST_HOST_BY_REGION = {
    EU: 'rest-eu.domestic.miele-iot.com',
    AS: 'rest-as.domestic.miele-iot.com',
    EU2: 'rest-eu2.domestic.miele-iot.com',
};

function b64url(buf) {
    return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function httpsRequest(method, urlStr, { headers = {}, body = null, timeout = 20000 } = {}) {
    return new Promise((resolve, reject) => {
        const u = new URL(urlStr);
        const req = https.request(
            { method, hostname: u.hostname, path: u.pathname + u.search, headers, timeout },
            res => {
                const chunks = [];
                res.on('data', c => chunks.push(c));
                res.on('end', () =>
                    resolve({
                        status: res.statusCode,
                        headers: res.headers,
                        body: Buffer.concat(chunks).toString('utf8'),
                    }),
                );
            },
        );
        req.on('error', reject);
        req.on('timeout', () => req.destroy(new Error('HTTPS Timeout')));
        if (body) {
            req.write(body);
        }
        req.end();
    });
}

/** Miele nennt hier je Land die Anmeldeadressen, ohne Anmeldung abrufbar. */
const LAENDER_URL = 'https://rest-eu.domestic.miele-iot.com/V3/Locales?org=';
const STANDARD_HOST = 'prod.map.miele-iot.com';

/**
 * Eigene Anmeldeadresse eines Landes, falls Miele eine nennt.
 *
 * Am 29.12.2026 abgefragt: Fuer Polen und Italien nennt Miele api.miele.com statt prod.map.miele-iot.com. Auf der
 * alten Adresse kam dort statt der Anmeldung "redirect URI did not match", auf der genannten die Anmeldeseite; die
 * uebrigen 16 Laender bleiben bei der alten. Token-Abruf dort laut ha-miele-at-lan (Issue #77) mit einem polnischen
 * Konto bestaetigt. Bei jeder Stoerung gilt wie bisher die Standardadresse.
 *
 * @param {string} cc Laendercode
 * @returns {Promise<{authorize: string, token: string}|null>} Adressen oder null fuer die Standardadresse
 */
async function anmeldeAdressen(cc) {
    try {
        const res = await httpsRequest('GET', LAENDER_URL + encodeURIComponent(String(cc).toUpperCase()), {
            headers: { Accept: 'application/json' },
            timeout: 5000,
        });
        const land = [JSON.parse(res.body)].flat()[0];
        const uri = typ => land.ciam.endpoints.find(e => e.type === typ).uri;
        const adressen = { authorize: uri('authorize'), token: uri('token') };
        // Code und Token gehen nur an Miele selbst.
        const vonMiele = Object.values(adressen).every(a => {
            const u = new URL(a);
            return u.protocol === 'https:' && /\.miele(-iot)?\.com$/.test(u.hostname);
        });
        return vonMiele && new URL(adressen.authorize).hostname !== STANDARD_HOST ? adressen : null;
    } catch {
        return null;
    }
}

/**
 * Autorisierungs-URL + PKCE-Challenge erzeugen.
 *
 * @param cc Laendercode des Miele-Kontos, etwa "de"
 * @param {{authorize: string, token: string}|null} [adressen] eigene Adressen des Landes (anmeldeAdressen)
 */
function buildAuthorizeUrl(cc, adressen = null) {
    cc = String(cc).toLowerCase();
    const clientId = CONSUMER_CLIENT_IDS[cc];
    if (!clientId) {
        throw new Error(`Unknown country "${cc}". Supported: ${Object.keys(CONSUMER_CLIENT_IDS).join(', ')}`);
    }
    const verifier = b64url(crypto.randomBytes(64));
    const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
    const state = b64url(crypto.randomBytes(16));
    const nonce = b64url(crypto.randomBytes(16));
    const params = new URLSearchParams({
        client_id: clientId,
        response_type: 'code',
        redirect_uri: REDIRECT_URI,
        scope: OAUTH_SCOPE,
        state,
        nonce,
        code_challenge: challenge,
        code_challenge_method: 'S256',
    });
    return {
        url: `${adressen ? adressen.authorize : `https://${STANDARD_HOST}/${cc}/authorize`}?${params}`,
        challenge: { verifier, state, nonce, cc, clientId, tokenUrl: adressen ? adressen.token : undefined },
    };
}

/**
 * `code` aus miele://oauth2-code/?code=...&state=... extrahieren (mit state-Prüfung).
 *
 * @param redirectUrl vollstaendige Weiterleitungs-URL aus dem Browser
 * @param expectedState state-Wert, der beim Erzeugen der Autorisierungs-URL vergeben wurde
 */
function parseRedirectUrl(redirectUrl, expectedState) {
    // miele:// ist kein von URL() parsebares Schema in allen Node-Versionen → manuell.
    const q = redirectUrl.includes('?') ? redirectUrl.slice(redirectUrl.indexOf('?') + 1) : '';
    const parsed = new URLSearchParams(q);
    if (parsed.get('error')) {
        throw new Error(`OAuth error: ${parsed.get('error')} ${parsed.get('error_description') || ''}`);
    }
    const code = parsed.get('code');
    if (!code) {
        throw new Error('No "code" in the pasted redirect URL.');
    }
    const state = parsed.get('state');
    if (expectedState && state !== expectedState) {
        throw new Error('state does not match (CSRF protection) - please create a new login URL.');
    }
    return code;
}

/**
 * code → Token.
 *
 * @param challenge PKCE-Daten aus buildAuthorizeUrl (clientId, verifier, cc)
 * @param code Autorisierungscode aus der Weiterleitung
 */
async function exchangeCode(challenge, code) {
    const body = new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id: challenge.clientId,
        redirect_uri: REDIRECT_URI,
        code_verifier: challenge.verifier,
    }).toString();
    const res = await httpsRequest('POST', challenge.tokenUrl || `https://${STANDARD_HOST}/${challenge.cc}/token`, {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body,
    });
    let tok;
    try {
        tok = JSON.parse(res.body);
    } catch {
        throw new Error(`Non-JSON token response: ${res.body.slice(0, 200)}`);
    }
    if (tok.error) {
        throw new Error(`Token-Endpoint: ${tok.error} ${tok.error_description || ''}`);
    }
    return tok;
}

/**
 * Access-Token erneuern (refresh_token kann rotieren).
 *
 * @param cc Laendercode des Miele-Kontos, etwa "de"
 * @param refreshToken bisheriger Refresh-Token
 */
async function refreshAccessToken(cc, refreshToken) {
    cc = String(cc).toLowerCase();
    const body = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: CONSUMER_CLIENT_IDS[cc],
    }).toString();
    const res = await httpsRequest('POST', `https://prod.map.miele-iot.com/${cc}/token`, {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body,
    });
    const tok = JSON.parse(res.body);
    if (tok.error) {
        throw new Error(`Refresh failed: ${tok.error} ${tok.error_description || ''}`);
    }
    return tok;
}

/**
 * Den Aufbau einer GroupKeyId-Antwort beschreiben, ohne einen Wert zu nennen (Issue #36).
 *
 * Der Adapter liest nur groupId, groupKey und devices. Verteilt Miele die Haushalte auf Seiten oder steckt etwas in
 * einem anderen Feld, faellt das sonst nirgends auf. Genannt werden nur Feldnamen aus Buchstaben - eine
 * Seriennummer oder GroupID als Schluessel erscheint als "?".
 *
 * @param {unknown} antwort geparste Antwort
 * @param {Record<string, unknown>} [kopf] Kopfzeilen der Antwort
 * @returns {string} Beschreibung, englisch
 */
function aufbauText(antwort, kopf = {}) {
    const felder = o =>
        o && typeof o === 'object'
            ? Object.keys(o)
                  .map(k => (/^[a-z_]{1,40}$/i.test(k) ? k : '?'))
                  .join(', ')
            : typeof o;
    const seiten = Object.keys(kopf).filter(k => /^link$|page|total|count|next/i.test(k));
    const teile = Array.isArray(antwort)
        ? [`list with ${antwort.length} entries`, ...new Set(antwort.map(g => `fields: ${felder(g)}`))]
        : [`no list but fields: ${felder(antwort)}`];
    return [...teile, seiten.length ? `paging headers: ${seiten.join(', ')}` : 'no paging headers'].join('; ');
}

/**
 * GET /V2/GroupKeyId/ → alle Haushalte des Kontos als { groupId, groupKey, devices }.
 *
 * @param accessToken gueltiger Access-Token
 * @param region Cloud-Region: "EU", "EU2" oder "AS"
 * @param {(text: string) => void} [aufbau] bekommt den Aufbau der Antwort, ohne Werte
 */
async function fetchHouseholds(accessToken, region = 'EU', aufbau = () => {}) {
    const host = REST_HOST_BY_REGION[String(region).toUpperCase()];
    if (!host) {
        throw new Error(`Unknown region "${region}"`);
    }
    const res = await httpsRequest('GET', `https://${host}/V2/GroupKeyId/`, {
        headers: {
            Authorization: `Bearer ${accessToken}`,
            Accept: 'application/json',
            'Accept-Language': 'de-DE',
            'User-Agent': 'Miele@mobile 2.3.3 Android',
        },
    });
    if (res.status === 403) {
        throw new Error(`GroupKeyId → 403 (token without mcs scope?). ${res.body.slice(0, 150)}`);
    }
    if (res.status !== 200) {
        throw new Error(`GroupKeyId → HTTP ${res.status}: ${res.body.slice(0, 150)}`);
    }
    const groups = JSON.parse(res.body);
    aufbau(aufbauText(groups, res.headers));
    if (!groups || !groups.length) {
        throw Object.assign(new Error('No household returned - account without paired appliances?'), { leer: true });
    }
    return groups.map(g => ({ groupId: g.groupId, groupKey: g.groupKey, devices: g.devices || [] }));
}

/**
 * Alle Haushalte des Kontos von beiden Miele-Servern holen (Issue #36).
 *
 * EU und EU2 zeigen auf denselben Server (DNS, 22.12.2026), AS auf einen zweiten. Der eingestellte wird zuerst
 * gezaehlt; faellt einer aus oder hat er keinen Haushalt, gilt der andere.
 *
 * @param {string} accessToken gueltiger Access-Token
 * @param {string} [region] eingestellte Region
 * @param {(text: string) => void} [log] bekommt je Server den Aufbau der Antwort, ohne Werte
 * @returns {Promise<{haushalte: Array<{groupId: string, groupKey: string, devices: object[], region: string}>, ausgefallen: string[],
 *          gemeldet: Array<{groupId: string, geraete: number, schluessel: boolean, region: string}>}>}
 *          Haushalte ohne Doppelte; gemeldet = alle Eintraege, auch ohne Schluessel und doppelte; ausgefallen = Meldungen der Server, die nicht geantwortet haben
 */
async function alleHaushalte(accessToken, region = 'EU', log = () => {}) {
    const regionen = [region, String(region).toUpperCase() === 'AS' ? 'EU' : 'AS'];
    const antworten = await Promise.allSettled(
        regionen.map(r => fetchHouseholds(accessToken, r, t => log(`server ${r}: ${t}`))),
    );
    const haushalte = [];
    const gemeldet = [];
    const fehler = [];
    antworten.forEach((antwort, i) => {
        if (antwort.status === 'rejected') {
            fehler.push(antwort.reason);
            return;
        }
        for (const h of antwort.value) {
            const kennung = String(h.groupId || '').toUpperCase();
            gemeldet.push({
                groupId: kennung,
                geraete: h.devices.length,
                schluessel: !!h.groupKey,
                region: regionen[i],
            });
            const doppelt = haushalte.some(x => String(x.groupId).toUpperCase() === kennung);
            if (kennung && h.groupKey && !doppelt) {
                haushalte.push({ ...h, region: regionen[i] });
            }
        }
    });
    const ausgefallen = fehler.filter(e => !e.leer);
    if (!haushalte.length) {
        // eine Stoerung sagt mehr als "kein Haushalt"
        const grund = ausgefallen[0] || fehler[0] || new Error('No household with a GroupKey returned.');
        throw Object.assign(grund, { gemeldet });
    }
    return { haushalte, gemeldet, ausgefallen: ausgefallen.map(e => e.message) };
}

/**
 * Den Haushalt waehlen, zu dem die Geraete im eigenen Netz gehoeren.
 *
 * Bis 0.7.5 galt immer der erste. Hat ein Konto mehrere (Ferienwohnung, frueherer Haushalt), kann das der
 * falsche sein - jedes Geraet antwortet dann mit 404 (Issue #36).
 *
 * @param {Array<{groupId: string, groupKey: string, devices: object[]}>} haushalte aus fetchHouseholds
 * @param {Array<string|undefined>} gruppenImNetz TXT "group" je gefundenem Geraet
 * @returns {{groupId: string, groupKey: string, devices: object[]}} der mit den meisten Geraeten im Netz,
 *          ohne Treffer der erste
 */
function haushaltWaehlen(haushalte, gruppenImNetz) {
    const gesehen = gruppenImNetz.map(g => String(g || '').toUpperCase());
    const treffer = h => gesehen.filter(g => g === String(h.groupId).toUpperCase()).length;
    return haushalte.reduce((best, h) => (treffer(h) > treffer(best) ? h : best));
}

/**
 * Haushalt waehlen und sagen, ob er zu den Geraeten im Netz passt.
 *
 * @param {Array<{groupId: string, groupKey: string, devices: object[]}>} haushalte aus alleHaushalte
 * @param {Array<string|undefined>} gruppenImNetz TXT "group" je gefundenem Geraet
 * @returns {{haushalt: object, passt: boolean|null}} passt = null, wenn im Netz kein Geraet eine Gruppe ansagt
 *          (etwa Docker im Bridge-Netz)
 */
function haushaltBestimmen(haushalte, gruppenImNetz) {
    const gesehen = gruppenImNetz.map(g => String(g || '').toUpperCase()).filter(Boolean);
    const haushalt = haushaltWaehlen(haushalte, gesehen);
    if (gesehen.includes(String(haushalt.groupId).toUpperCase())) {
        return { haushalt, passt: true };
    }
    // Ohne Treffer der erste, der Geraete hat - ein leerer nuetzt niemandem.
    return {
        haushalt: haushalte.find(h => h.devices.length) || haushalte[0],
        passt: gesehen.length ? false : null,
    };
}

module.exports = {
    CONSUMER_CLIENT_IDS,
    REDIRECT_URI,
    OAUTH_SCOPE,
    REST_HOST_BY_REGION,
    anmeldeAdressen,
    buildAuthorizeUrl,
    parseRedirectUrl,
    exchangeCode,
    refreshAccessToken,
    aufbauText,
    fetchHouseholds,
    alleHaushalte,
    haushaltWaehlen,
    haushaltBestimmen,
};
