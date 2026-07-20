/**
 * Config Service
 * Provides configuration data like holidays, business day info, etc.
 */

import { businessDayService } from '../../shared/utils/businessDayUtils.js';
import type { HolidaysResponse, AvailableYearsResponse } from './configTypes.js';

export class ConfigService {
    /**
     * Get NCR holidays for a specific year.
     */
    getHolidays(year: number): HolidaysResponse {
        const holidays = businessDayService.getNcrHolidaysAsStrings(year);
        return {
            year,
            holidays,
            count: holidays.length,
        };
    }

    /**
     * Get all years with defined holidays.
     */
    getAvailableHolidayYears(): AvailableYearsResponse {
        return {
            years: businessDayService.getAvailableHolidayYears(),
        };
    }

    /**
     * Get holidays for multiple years.
     */
    getHolidaysMultiYear(years: number[]): Record<number, string[]> {
        const result: Record<number, string[]> = {};
        for (const year of years) {
            result[year] = businessDayService.getNcrHolidaysAsStrings(year);
        }
        return result;
    }

    /**
     * Get business day information for a specific month.
     */
    getMonthBusinessDayInfo(year: number, month: number): {
        year: number;
        month: number;
        totalBusinessDays: number;
        snapshotDate: string | null;
        bd15: string | null;
        bd16: string | null;
    } {
        const totalBd = businessDayService.countBusinessDaysInMonth(year, month);
        const snapshotDate = businessDayService.getSnapshotDate(year, month);
        const bd15 = businessDayService.getNthBusinessDay(year, month, 15);
        const bd16 = businessDayService.getNthBusinessDay(year, month, 16);

        return {
            year,
            month,
            totalBusinessDays: totalBd,
            snapshotDate: snapshotDate?.toISOString().slice(0, 10) ?? null,
            bd15: bd15?.toISOString().slice(0, 10) ?? null,
            bd16: bd16?.toISOString().slice(0, 10) ?? null,
        };
    }
}

// Singleton instance
export const configService = new ConfigService();
