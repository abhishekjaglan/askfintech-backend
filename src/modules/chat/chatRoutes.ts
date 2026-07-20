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
 *               selectedDatasets:
 *                 type: array
 *                 items:
 *                   type: string
 *                 description: Dataset manifest keys (for example ["mje_ncr"], from GET /api/datasets). When present, routes the request to the DAG text-to-SQL engine instead of the general planner-executor.
 *     responses:
 *       200:
 *         description: SSE stream with dag_created/node_* events for text-to-SQL requests, or plan_created/step_* events otherwise, ending with a complete event
 *         content:
 *           text/event-stream:
 *             schema:
 *               type: string
 *       400:
 *         description: Invalid request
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
