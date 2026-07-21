/**
 * Config Types
 * Type definitions for configuration endpoints.
 */

export interface HolidayInfo {
    date: string;           // YYYY-MM-DD
    name?: string;          // Optional description
}

export interface HolidaysResponse {
    year: number;
    holidays: string[];     // Array of YYYY-MM-DD strings
    count: number;
}

export interface AvailableYearsResponse {
    years: number[];
}
