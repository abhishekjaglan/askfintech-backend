/**
 * Config Routes
 * API endpoints for configuration data (holidays, business days, etc.)
 */

import { Router } from 'express';
import { configController } from './configController.js';

export const configRouter = Router();

/**
 * GET /api/config/holidays
 * Get NCR holidays for a specific year.
 * Query: ?year=2026 (defaults to current year)
 */
configRouter.get('/holidays', configController.getHolidays.bind(configController));

/**
 * GET /api/config/holidays/years
 * Get list of years with defined holidays.
 */
configRouter.get('/holidays/years', configController.getAvailableYears.bind(configController));

/**
 * GET /api/config/holidays/multi
 * Get holidays for multiple years.
 * Query: ?years=2025,2026,2027
 */
configRouter.get('/holidays/multi', configController.getHolidaysMultiYear.bind(configController));

/**
 * GET /api/config/business-days
 * Get business day information for a specific month.
 * Query: ?year=2026&month=5
 */
configRouter.get('/business-days', configController.getMonthBusinessDayInfo.bind(configController));

// export default configRouter;
