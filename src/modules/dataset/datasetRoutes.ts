/**
 * Dataset Routes
 *
 * GET /api/datasets — selectable text-to-SQL datasets for the frontend picker.
 */

import { Router } from 'express';
import { authMiddleware } from '../../shared/middlewares/authMiddleware.js';
import { datasetController } from './datasetController.js';

const router = Router();

router.use(authMiddleware);

/**
 * @swagger
 * /datasets:
 *   get:
 *     summary: List selectable datasets for the text-to-SQL chat picker
 *     tags: [Datasets]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Dataset manifest entries (key, displayName, description)
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Server error
 */
router.get('/', datasetController.listDatasets.bind(datasetController));

export default router;
