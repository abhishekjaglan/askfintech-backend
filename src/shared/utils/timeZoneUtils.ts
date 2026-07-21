export interface TimeZoneDateParts {
    year: number;
    month: number;
    day: number;
    hour: number;
    minute: number;
    second: number;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timeZone: string): Intl.DateTimeFormat {
    const cached = formatterCache.get(timeZone);
    if (cached) {
        return cached;
    }

    const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone,
        hour12: false,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
    });
    formatterCache.set(timeZone, formatter);
    return formatter;
}

function parsePart(value: string | undefined, partName: string): number {
    const parsed = Number.parseInt(value ?? '', 10);
    if (!Number.isFinite(parsed)) {
        throw new Error(`Unable to parse "${partName}" from timezone date parts`);
    }
    return parsed;
}

/**
 * Returns wall-clock date/time parts for a specific IANA timezone.
 */
export function getDatePartsInTimeZone(date: Date, timeZone: string): TimeZoneDateParts {
    const parts = getFormatter(timeZone).formatToParts(date);
    const map = new Map(parts.map((part) => [part.type, part.value]));

    let hour = parsePart(map.get('hour'), 'hour');

    // Some Node/ICU builds format midnight as 24:00 instead of 00:00.
    // Treat that as start-of-day so downstream UTC conversion and cron
    // expression generation do not shift the timestamp by one day.
    if (hour === 24) {
        hour = 0;
    }

    return {
        year: parsePart(map.get('year'), 'year'),
        month: parsePart(map.get('month'), 'month'),
        day: parsePart(map.get('day'), 'day'),
        hour,
        minute: parsePart(map.get('minute'), 'minute'),
        second: parsePart(map.get('second'), 'second'),
    };
}

/**
 * Convert a wall-clock date/time in a specific IANA timezone into a UTC Date.
 * Example: 2026-05-22 00:00 in America/New_York -> 2026-05-22T04:00:00.000Z
 */
export function zonedDateTimeToUtcDate(
    year: number,
    month: number,
    day: number,
    hour: number,
    minute: number,
    second: number,
    timeZone: string,
): Date {
    // Start with naive UTC guess, then iteratively correct until wall-clock parts match.
    let utcGuess = new Date(Date.UTC(year, month - 1, day, hour, minute, second));

    for (let i = 0; i < 4; i++) {
        const parts = getDatePartsInTimeZone(utcGuess, timeZone);
        const targetMs = Date.UTC(year, month - 1, day, hour, minute, second);
        const actualMs = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
        const deltaMs = targetMs - actualMs;

        if (deltaMs === 0) {
            break;
        }
        utcGuess = new Date(utcGuess.getTime() + deltaMs);
    }

    return utcGuess;
}
