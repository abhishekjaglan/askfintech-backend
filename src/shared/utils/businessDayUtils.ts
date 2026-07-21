/**
 * Business Day Service
 * 
 * NCR-specific business day calculations excluding weekends and NCR U.S. holidays.
 * Exported as singleton for use across the application.
 * 
 * Used for:
 *   - Auto-snapshot scheduling (BD15 cutoff)
 *   - BD label generation for MJE dashboard
 *   - Period calculations
 */

/**
 * NCR U.S. Holidays by year.
 * These are the holidays recognized by NCR HR where business days are excluded.
 * 
 * Format: Array of [month (1-12), day] tuples for each year.
 * Update this list annually when HR confirms the holiday schedule.
 */
const NCR_HOLIDAYS_BY_YEAR: Record<number, [number, number][]> = {
    2025: [
        [1, 1],   // New Year's Day
        [1, 20],  // MLK Day
        [5, 26],  // Memorial Day
        [7, 4],   // Independence Day (observed)
        [9, 1],   // Labor Day
        [11, 27], // Thanksgiving
        [12, 25], // Christmas
    ],
    2026: [
        [1, 1],   // New Year's Day
        [1, 19],  // MLK Day
        [5, 25],  // Memorial Day
        [7, 3],   // Independence Day (observed - July 4 is Saturday)
        [9, 7],   // Labor Day
        [11, 26], // Thanksgiving
        [12, 25], // Christmas
    ],
    2027: [
        [1, 1],   // New Year's Day
        [1, 18],  // MLK Day (3rd Monday)
        [5, 31],  // Memorial Day (last Monday)
        [7, 5],   // Independence Day (observed - July 4 is Sunday)
        [9, 6],   // Labor Day (1st Monday)
        [11, 25], // Thanksgiving (4th Thursday)
        [12, 24], // Christmas (observed - Dec 25 is Saturday)
    ],
};

const SNAPSHOT_BUSINESS_DAY = 16;
const SNAPSHOT_CUTOFF_BUSINESS_DAY = SNAPSHOT_BUSINESS_DAY - 1;

export class BusinessDayService {
    private readonly holidaysByYear = NCR_HOLIDAYS_BY_YEAR;

    /**
     * Get NCR holidays for a specific year as Date objects.
     * Returns an empty array for years without defined holidays.
     */
    getNcrHolidays(year: number): Date[] {
        const holidayTuples = this.holidaysByYear[year];
        if (!holidayTuples) {
            return [];
        }
        return holidayTuples.map(([month, day]) => new Date(year, month - 1, day));
    }

    /**
     * Get NCR holidays for a year as ISO date strings (YYYY-MM-DD).
     * Useful for API responses and frontend caching.
     */
    getNcrHolidaysAsStrings(year: number): string[] {
        return this.getNcrHolidays(year).map(d => d.toISOString().slice(0, 10));
    }

    /**
     * Get all defined NCR holiday years.
     */
    getAvailableHolidayYears(): number[] {
        return Object.keys(this.holidaysByYear).map(Number).sort();
    }

    /**
     * Check if a date is an NCR holiday.
     */
    isNcrHoliday(date: Date, holidays?: Date[]): boolean {
        const year = date.getFullYear();
        const holidayList = holidays ?? this.getNcrHolidays(year);
        
        const dateStr = date.toISOString().slice(0, 10);
        return holidayList.some(h => h.toISOString().slice(0, 10) === dateStr);
    }

    /**
     * Check if a date is a weekend (Saturday or Sunday).
     */
    isWeekend(date: Date): boolean {
        const day = date.getDay();
        return day === 0 || day === 6;
    }

    /**
     * Check if a date is a business day (not weekend, not NCR holiday).
     */
    isBusinessDay(date: Date, holidays?: Date[]): boolean {
        return !this.isWeekend(date) && !this.isNcrHoliday(date, holidays);
    }

    /**
     * Get the Nth business day of a given month (1-indexed).
     * Returns null if the month doesn't have N business days.
     * 
     * @param year - Full year (e.g., 2026)
     * @param month - Month (1-12)
     * @param n - Business day number (1 = first business day)
     * @returns Date object or null if not found
     */
    getNthBusinessDay(year: number, month: number, n: number): Date | null {
        if (n < 1) return null;
        
        const holidays = this.getNcrHolidays(year);
        const daysInMonth = new Date(year, month, 0).getDate();
        
        let bdCount = 0;
        for (let day = 1; day <= daysInMonth; day++) {
            const date = new Date(year, month - 1, day);
            if (this.isBusinessDay(date, holidays)) {
                bdCount++;
                if (bdCount === n) {
                    return date;
                }
            }
        }
        
        return null;
    }

    /**
     * Get the business day number for a specific date within its month.
     * Returns 0 if the date is not a business day.
     * 
     * @param date - Date to check
     * @returns Business day number (1-indexed) or 0 if not a business day
     */
    getBusinessDayNumber(date: Date): number {
        const year = date.getFullYear();
        const month = date.getMonth();
        const dayOfMonth = date.getDate();
        const holidays = this.getNcrHolidays(year);
        
        if (!this.isBusinessDay(date, holidays)) {
            return 0;
        }
        
        let bdCount = 0;
        for (let day = 1; day <= dayOfMonth; day++) {
            const d = new Date(year, month, day);
            if (this.isBusinessDay(d, holidays)) {
                bdCount++;
            }
        }
        
        return bdCount;
    }

    /**
     * Count total business days in a month.
     */
    countBusinessDaysInMonth(year: number, month: number): number {
        const holidays = this.getNcrHolidays(year);
        const daysInMonth = new Date(year, month, 0).getDate();
        
        let count = 0;
        for (let day = 1; day <= daysInMonth; day++) {
            const date = new Date(year, month - 1, day);
            if (this.isBusinessDay(date, holidays)) {
                count++;
            }
        }
        
        return count;
    }

    /**
    * Get the snapshot date for a given month (the 16th business day).
    * The snapshot is taken at 12:01 AM ET on BD16.
     * 
     * @param year - Full year
     * @param month - Month (1-12)
     * @returns Date of BD15, or null if month doesn't have enough business days
     */
    getSnapshotDate(year: number, month: number): Date | null {
        return this.getNthBusinessDay(year, month, SNAPSHOT_BUSINESS_DAY);
    }

    /**
    * Get the cutoff date for a period (BD15 = last day before BD16 snapshot).
    * Data cutoff is end of BD15; snapshot is taken at 12:01 AM on BD16.
     */
    getCutoffDate(year: number, month: number): Date | null {
        return this.getNthBusinessDay(year, month, SNAPSHOT_CUTOFF_BUSINESS_DAY);
    }

    /**
     * Convert a period YYYYMM to the previous period (with year rollover).
     * e.g., 202601 -> 202512, 202605 -> 202604
     */
    getPreviousPeriod(yyyymm: number): number {
        const year = Math.floor(yyyymm / 100);
        const month = yyyymm % 100;
        
        if (month === 1) {
            return (year - 1) * 100 + 12;
        }
        return yyyymm - 1;
    }

    /**
     * Convert a period YYYYMM to the next period (with year rollover).
     * e.g., 202512 -> 202601, 202604 -> 202605
     */
    getNextPeriod(yyyymm: number): number {
        const year = Math.floor(yyyymm / 100);
        const month = yyyymm % 100;
        
        if (month === 12) {
            return (year + 1) * 100 + 1;
        }
        return yyyymm + 1;
    }

    /**
     * Get period YYYYMM from a Date object.
     */
    getPeriodFromDate(date: Date): number {
        return date.getFullYear() * 100 + (date.getMonth() + 1);
    }

    /**
     * Format a business day label.
     * @param bdNumber - Business day number (1-indexed)
     * @param includeMonth - Whether to include month prefix (e.g., "May BD - 3")
     * @param monthName - Optional month name for multi-month displays
     */
    formatBDLabel(bdNumber: number, includeMonth = false, monthName?: string): string {
        if (includeMonth && monthName) {
            return `${monthName} BD - ${bdNumber}`;
        }
        return `BD - ${bdNumber}`;
    }

    /**
     * Check if today is the snapshot day (BD15) for the current month.
     */
    isTodaySnapshotDay(): boolean {
        const today = new Date();
        const year = today.getFullYear();
        const month = today.getMonth() + 1;
        
        const snapshotDate = this.getSnapshotDate(year, month);
        if (!snapshotDate) return false;
        
        return today.toISOString().slice(0, 10) === snapshotDate.toISOString().slice(0, 10);
    }

    /**
     * Get the next upcoming snapshot date from today.
     * Checks current month first, then next month.
     */
    getNextSnapshotDate(): { date: Date; period: number } | null {
        const now = new Date();
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const currentYear = now.getFullYear();
        const currentMonth = now.getMonth() + 1;
        
        // Check current month
        const currentMonthSnapshot = this.getSnapshotDate(currentYear, currentMonth);
        if (currentMonthSnapshot && currentMonthSnapshot >= today) {
            return {
                date: currentMonthSnapshot,
                period: this.getPeriodFromDate(currentMonthSnapshot),
            };
        }
        
        // Check next month
        const nextPeriod = this.getNextPeriod(currentYear * 100 + currentMonth);
        const nextYear = Math.floor(nextPeriod / 100);
        const nextMonth = nextPeriod % 100;
        const nextMonthSnapshot = this.getSnapshotDate(nextYear, nextMonth);
        
        if (nextMonthSnapshot) {
            return {
                date: nextMonthSnapshot,
                period: nextPeriod,
            };
        }
        
        return null;
    }
}

// Singleton instance
export const businessDayService = new BusinessDayService();
