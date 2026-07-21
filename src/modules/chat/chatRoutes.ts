import { Router } from 'express';
import { authMiddleware } from '../../shared/middlewares/authMiddleware.js';
import { chatController } from './chatController.js';
import { chatStreamController } from './chatStreamController.js';

const chatRouter = Router();

// All chat routes require authentication
chatRouter.use(authMiddleware);

/**
 * @swagger
 * /chat:
 *   post:
 *     summary: Chat with MCP tools
 *     tags: [Chat]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - prompt
 *             properties:
 *               prompt:
 *                 type: string
 *                 example: What is our authentication policy?
 *                 description: User question or prompt
 *               conversationId:
 *                 type: string
 *                 description: Optional conversation ID to continue existing chat
 *               temperature:
 *                 type: number
 *                 minimum: 0
 *                 maximum: 2
 *                 default: 0.7
 *                 description: Controls randomness (0=deterministic, 2=creative)
 *               maxTokens:
 *                 type: number
 *                 description: Maximum tokens in response
 *               analysisMode:
 *                 type: string
 *                 enum: [auto, fast, deep]
 *                 default: auto
 *                 description: Controls orchestration depth and planning strategy
 *               allowWriteTools:
 *                 type: boolean
 *                 default: false
 *                 description: Explicit approval gate for mutating tools (for example Confluence page create/update)
 *     responses:
 *       200:
 *         description: Successful response with answer and sources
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
 *                     answer:
 *                       type: string
 *                     sources:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           fileId:
 *                             type: string
 *                           fileName:
 *                             type: string
 *                           quote:
 *                             type: string
 *                     conversationId:
 *                       type: string
 *                     processingTimeMs:
 *                       type: number
 *       400:
 *         description: Invalid request
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Server error
 */
chatRouter.post('/', chatController.chat.bind(chatController));

/**
 * @swagger
 * /chat/stream:
 *   post:
 *     summary: Chat with streaming plan-execute progress (SSE)
 *     tags: [Chat]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - prompt
 *             properties:
 *               prompt:
 *                 type: string
 *                 description: User question or prompt
 *               conversationId:
 *                 type: string
 *                 description: Optional conversation ID to continue existing chat
 *               temperature:
 *                 type: number
 *                 minimum: 0
 *                 maximum: 2
 *                 default: 0.2
 *               maxTokens:
 *                 type: number
 *                 description: Maximum tokens in response
 *               analysisMode:
 *                 type: string
 *                 enum: [auto, fast, deep]
 *                 default: auto
 *                 description: Controls orchestration depth and planning strategy
 *               allowWriteTools:
 *                 type: boolean
 *                 default: false
 *                 description: Explicit approval gate for mutating tools (for example Confluence page create/update)
 *               mode:
 *                 type: string
 *                 enum: [business, developer]
 *                 default: business
 *                 description: >
 *                   Mode-scoped orchestrator. 'business' routes to the constrained text-to-SQL DAG
 *                   engine and REQUIRES at least one entry in selectedDatasets (returns 400
 *                   otherwise). 'developer' routes to a single bounded LLM tool-selection loop over
 *                   GitHub analysis, Confluence page read/write, and Confluence-knowledge-base
 *                   search tools — selectedDatasets is not used in this mode.
 *               selectedDatasets:
 *                 type: array
 *                 items:
 *                   type: string
 *                 description: Dataset manifest keys (for example ["mje_ncr"], from GET /api/datasets). Required (non-empty) when mode is 'business'.
 *     responses:
 *       200:
 *         description: SSE stream with dag_created/node_* events for Business mode, or step_* events for Developer mode, ending with a complete event
 *         content:
 *           text/event-stream:
 *             schema:
 *               type: string
 *       400:
 *         description: Invalid request (missing prompt, invalid mode, or Business mode with no selectedDatasets)
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Server error
 */
chatRouter.post('/stream', chatStreamController.streamChat.bind(chatStreamController));

/**
 * @swagger
 * /chat/history/{threadId}:
 *   get:
 *     summary: Get conversation history for a thread
 *     tags: [Chat]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: threadId
 *         required: true
 *         schema:
 *           type: string
 *         description: Thread ID from previous chat
 *     responses:
 *       200:
 *         description: Thread history retrieved
 *       400:
 *         description: Invalid thread ID
 *       401:
 *         description: Unauthorized
 */
chatRouter.get('/history/:threadId', chatController.getHistory.bind(chatController));

export default chatRouter;
