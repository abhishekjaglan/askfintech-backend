/**
 * Jira Intake Routes
 *
 * Endpoints for Jira intake form metadata and Story creation.
 * All routes require authentication + jira_intake:submit permission.
 */

import multer from 'multer';
import { createFeatureRouter } from '../../shared/middlewares/authorizationMiddleware.js';
import { jiraIntakeController } from './jiraIntakeController.js';

// All routes require authentication + jira_intake:submit permission
export const jiraIntakeRouter = createFeatureRouter('jira_intake', 'submit');
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } }); // 50 MB

/**
 * @swagger
 * /jira-intake/metadata:
 *   get:
 *     summary: Get Jira intake form metadata (components, priorities, custom field options)
 *     tags: [Jira Intake]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Form metadata with dropdown options
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 data:
 *                   type: object
 *                   properties:
 *                     components:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           id:
 *                             type: string
 *                           name:
 *                             type: string
 *                     priorities:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           id:
 *                             type: string
 *                           name:
 *                             type: string
 *                     improvementTypes:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           id:
 *                             type: string
 *                           value:
 *                             type: string
 *                     tshirtSizes:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           id:
 *                             type: string
 *                           value:
 *                             type: string
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 */
jiraIntakeRouter.get(
    '/metadata',
    jiraIntakeController.getMetadata.bind(jiraIntakeController),
);

/**
 * @swagger
 * /jira-intake/issues:
 *   post:
 *     summary: Create a Jira Story in FTCRI project
 *     tags: [Jira Intake]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - summary
 *               - componentId
 *               - requestDetails
 *               - businessJustification
 *               - priorityId
 *             properties:
 *               summary:
 *                 type: string
 *                 description: Issue title
 *               improvementType:
 *                 type: string
 *                 description: Value for Improvement Type custom field
 *               componentId:
 *                 type: string
 *                 description: Component ID from /metadata
 *               requestDetails:
 *                 type: string
 *                 description: Detailed description of the request
 *               businessJustification:
 *                 type: string
 *                 description: Why this change is needed
 *               priorityId:
 *                 type: string
 *                 description: Priority ID from /metadata
 *               needByDate:
 *                 type: string
 *                 format: date
 *                 description: Due date (YYYY-MM-DD)
 *               tshirtSize:
 *                 type: string
 *                 description: Value for T-shirt Sizing custom field
 *               riskDependency:
 *                 type: string
 *                 description: Risk or dependency notes
 *               riskDetails:
 *                 type: string
 *                 description: Additional risk details
 *     responses:
 *       201:
 *         description: Issue created successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 data:
 *                   type: object
 *                   properties:
 *                     id:
 *                       type: string
 *                     key:
 *                       type: string
 *                     self:
 *                       type: string
 *       400:
 *         description: Validation error
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 */
jiraIntakeRouter.post(
    '/issues',
    jiraIntakeController.createIssue.bind(jiraIntakeController),
);

/**
 * @swagger
 * /jira-intake/issues/{issueKey}/attachments:
 *   post:
 *     summary: Upload an attachment to an existing Jira issue
 *     tags: [Jira Intake]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: issueKey
 *         required: true
 *         schema:
 *           type: string
 *         description: Jira issue key (e.g. FTCRI-25)
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required:
 *               - file
 *             properties:
 *               file:
 *                 type: string
 *                 format: binary
 *     responses:
 *       200:
 *         description: Attachment uploaded
 *       400:
 *         description: No file provided
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 */
jiraIntakeRouter.post(
    '/issues/:issueKey/attachments',
    upload.single('file'),
    jiraIntakeController.uploadAttachment.bind(jiraIntakeController),
);

/**
 * @swagger
 * /jira-intake/mine:
 *   get:
 *     summary: Get the current user's Jira intake submissions
 *     tags: [Jira Intake]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: User's submissions list
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 */
jiraIntakeRouter.get(
    '/mine',
    jiraIntakeController.getMySubmissions.bind(jiraIntakeController),
);

// export default jiraIntakeRouter;
