'use strict';

/*
 * Verbrauch und Dauer je Programm an einen History-Adapter geben.
 *
 * `storeState` mit {id, state: {val, ts, ack}} nehmen history, influxdb und sql gleich an und antworten mit
 * {success} oder {error} - gelesen im Quellcode von history 5.5.0, influxdb 5.6.0 und sql 4.9.0.
 * An den Objekten wird dabei nichts eingetragen (kein common.custom).
 */

/** So lange wird auf die Antwort gewartet (ms). */
const WARTEN_MS = 10000;

/**
 * Welche Instanz gilt?
 *
 * @param {string} gewaehlt eingestellte Instanz
 * @param {string[]} vorhanden Instanzen mit common.getHistory
 * @param {string} [standard] Standard-History aus system.config
 * @returns {string} Instanz oder '' (keine)
 */
function waehlen(gewaehlt, vorhanden, standard) {
    if (vorhanden.includes(gewaehlt)) {
        return gewaehlt;
    }
    return standard && vorhanden.includes(standard) ? standard : '';
}

/**
 * Eine Meldung nur einmal je Adapterlauf ausgeben, danach auf debug.
 *
 * @param {object} adapter Adapter
 * @param {'info'|'warn'} stufe Logstufe beim ersten Mal
 * @param {string} text Meldung
 */
function einmal(adapter, stufe, text) {
    adapter._historyGemeldet = adapter._historyGemeldet || new Set();
    const neu = !adapter._historyGemeldet.has(text);
    adapter._historyGemeldet.add(text);
    adapter.log[neu ? stufe : 'debug'](text);
}

/**
 * Geltende Instanz ermitteln. Ist die Instanzliste nicht lesbar, gilt die eingestellte.
 *
 * @param {object} adapter Adapter
 * @returns {Promise<string>} Instanz oder ''
 */
async function ermitteln(adapter) {
    const gewaehlt = adapter.config.historyInstance || 'history.0';
    let vorhanden;
    let standard;
    try {
        const sicht = await adapter.getObjectViewAsync('system', 'instance', {
            startkey: 'system.adapter.',
            endkey: 'system.adapter.\u9999',
        });
        vorhanden = sicht.rows
            .filter(z => z.value && z.value.common && z.value.common.getHistory)
            .map(z => z.id.slice('system.adapter.'.length));
        const sys = await adapter.getForeignObjectAsync('system.config');
        standard = (sys && sys.common && sys.common.defaultHistory) || '';
    } catch (e) {
        adapter.log.debug(`History instances not readable (${e.message}) - using ${gewaehlt}`);
        return gewaehlt;
    }
    const instanz = waehlen(gewaehlt, vorhanden, standard);
    if (!instanz) {
        einmal(
            adapter,
            'info',
            `History instance ${gewaehlt} not found and no default history set - consumption per programme is not ` +
                "written to a database. Choose an instance on the 'History' tab or switch the option off there.",
        );
    } else if (instanz !== gewaehlt) {
        einmal(adapter, 'info', `History instance ${gewaehlt} not found - using the default history ${instanz}`);
    }
    return instanz;
}

/**
 * Einen abgeschlossenen Zyklus schreiben. Zeitstempel ist das Zyklusende, nicht der Schreibzeitpunkt.
 *
 * @param {object} adapter Adapter
 * @param {string} deviceId Geraete-ID
 * @param {{energyKwh: number|null, waterL: number|null, dauerS: number, ende: number}} eintrag Zyklus
 */
async function zyklusSchreiben(adapter, deviceId, eintrag) {
    if (adapter.config.historyWrite === false) {
        return;
    }
    const instanz = await ermitteln(adapter);
    if (!instanz) {
        return;
    }
    const alive = await adapter.getForeignStateAsync(`system.adapter.${instanz}.alive`);
    if (alive && alive.val === false) {
        einmal(adapter, 'warn', `History instance ${instanz} is not running - this programme is not written to it`);
        return;
    }
    for (const [sub, wert] of [
        ['energyKwh', eintrag.energyKwh],
        ['waterL', eintrag.waterL],
        ['durationMin', Math.round(eintrag.dauerS / 60)],
    ]) {
        if (wert == null) {
            continue;
        }
        adapter.sendTo(
            instanz,
            'storeState',
            {
                id: `${adapter.namespace}.${deviceId}.history.${sub}`,
                state: { val: wert, ts: eintrag.ende, ack: true },
            },
            antwort => {
                // Ohne Antwort in der Wartezeit liefert js-controller ein Error-Objekt.
                const fehler = antwort && (antwort instanceof Error ? antwort.message : antwort.error);
                if (fehler) {
                    const grund = [fehler, ...(antwort.errors || [])].join(' - ');
                    einmal(adapter, 'warn', `History instance ${instanz} did not store ${sub}: ${grund}`);
                }
            },
            { timeout: WARTEN_MS },
        );
    }
}

module.exports = { waehlen, zyklusSchreiben };
