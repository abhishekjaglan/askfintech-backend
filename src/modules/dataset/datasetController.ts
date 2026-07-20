/**
 * Dataset Controller
 *
 * Exposes the dataset manifest (mcp/text2sql's DATASET_MANIFEST, the single
 * source of truth for selectable text-to-SQL tables) to the frontend picker.
 */

import type { Request, Response } from 'express';
import { datasetCatalogService } from './datasetCatalogService.js';
import { logger } from '../../shared/utils/logger.js';

export class DatasetController {
    private readonly catalog = datasetCatalogService;

    /**
     * List selectable datasets for the text-to-SQL chat picker.
     * GET /api/datasets
     */
    public async listDatasets(_req: Request, res: Response): Promise<void> {
        try {
            const datasets = await this.catalog.listDatasets();
            res.json({ datasets });
        } catch (error: any) {
            logger.error('Error fetching dataset catalog:', error);
            res.status(500).json({ error: 'Failed to fetch dataset catalog' });
        }
    }
}

export const datasetController = new DatasetController();
