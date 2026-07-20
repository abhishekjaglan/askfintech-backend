/**
 * Config Controller
 * HTTP request handlers for configuration endpoints.
 */

import type { Request, Response } from 'express';
import { configService, ConfigService } from './configService.js';
import { logger } from '../../shared/utils/logger.js';

export class ConfigController {
    constructor(private readonly service: ConfigService = configService) {}

    /**
     * GET /api/config/holidays
     * Get NCR holidays for a specific year.
     * Query params: year (required, or defaults to current year)
     */
    getHolidays(req: Request, res: Response): void {
        try {
            const yearParam = req.query.year as string;
            const year = yearParam ? parseInt(yearParam, 10) : new Date().getFullYear();

            if (isNaN(year) || year < 2000 || year > 2100) {
                res.status(400).json({
                    success: false,
                    error: 'Invalid year parameter',
                });
                return;
            }

            const result = this.service.getHolidays(year);
            res.json({
                success: true,
                data: result,
            });
        } catch (error: any) {
            logger.error('❌ Failed to get holidays:', error.message);
            res.status(500).json({
                success: false,
                error: 'Failed to fetch holidays',
            });
        }
    }

    /**
     * GET /api/config/holidays/years
     * Get list of years with defined holidays.
     */
    getAvailableYears(req: Request, res: Response): void {
        try {
            const result = this.service.getAvailableHolidayYears();
            res.json({
                success: true,
                data: result,
            });
        } catch (error: any) {
            logger.error('❌ Failed to get available years:', error.message);
            res.status(500).json({
                success: false,
                error: 'Failed to fetch available years',
            });
        }
    }

    /**
     * GET /api/config/holidays/multi
     * Get holidays for multiple years.
     * Query params: years (comma-separated, e.g., "2025,2026,2027")
     */
    getHolidaysMultiYear(req: Request, res: Response): void {
        try {
            const yearsParam = req.query.years as string;
            
            if (!yearsParam) {
                res.status(400).json({
                    success: false,
                    error: 'years parameter required (comma-separated)',
                });
                return;
            }

            const years = yearsParam.split(',').map(y => parseInt(y.trim(), 10));
            
            if (years.some(y => isNaN(y) || y < 2000 || y > 2100)) {
                res.status(400).json({
                    success: false,
                    error: 'Invalid year in list',
                });
                return;
            }

            const result = this.service.getHolidaysMultiYear(years);
            res.json({
                success: true,
                data: result,
            });
        } catch (error: any) {
            logger.error('❌ Failed to get multi-year holidays:', error.message);
            res.status(500).json({
                success: false,
                error: 'Failed to fetch holidays',
            });
        }
    }

    /**
     * GET /api/config/business-days
     * Get business day information for a specific month.
     * Query params: year, month
     */
    getMonthBusinessDayInfo(req: Request, res: Response): void {
        try {
            const yearParam = req.query.year as string;
            const monthParam = req.query.month as string;

            const year = yearParam ? parseInt(yearParam, 10) : new Date().getFullYear();
            const month = monthParam ? parseInt(monthParam, 10) : new Date().getMonth() + 1;

            if (isNaN(year) || year < 2000 || year > 2100) {
                res.status(400).json({
                    success: false,
                    error: 'Invalid year parameter',
                });
                return;
            }

            if (isNaN(month) || month < 1 || month > 12) {
                res.status(400).json({
                    success: false,
                    error: 'Invalid month parameter (1-12)',
                });
                return;
            }

            const result = this.service.getMonthBusinessDayInfo(year, month);
            res.json({
                success: true,
                data: result,
            });
        } catch (error: any) {
            logger.error('❌ Failed to get business day info:', error.message);
            res.status(500).json({
                success: false,
                error: 'Failed to fetch business day info',
            });
        }
    }
}

// Singleton instance
export const configController = new ConfigController();
