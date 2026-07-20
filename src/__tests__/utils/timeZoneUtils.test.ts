import { getDatePartsInTimeZone, zonedDateTimeToUtcDate } from '../../shared/utils/timeZoneUtils';

describe('timeZoneUtils', () => {
  it('converts New York midnight in DST to correct UTC instant', () => {
    const utc = zonedDateTimeToUtcDate(2026, 5, 22, 0, 0, 0, 'America/New_York');
    expect(utc.toISOString()).toBe('2026-05-22T04:00:00.000Z');
  });

  it('converts New York midnight in standard time to correct UTC instant', () => {
    const utc = zonedDateTimeToUtcDate(2026, 11, 22, 0, 0, 0, 'America/New_York');
    expect(utc.toISOString()).toBe('2026-11-22T05:00:00.000Z');
  });

  it('reads wall-clock parts in target timezone', () => {
    const date = new Date('2026-05-22T04:00:00.000Z');
    const parts = getDatePartsInTimeZone(date, 'America/New_York');
    expect(parts).toEqual({
      year: 2026,
      month: 5,
      day: 22,
      hour: 0,
      minute: 0,
      second: 0,
    });
  });
});
