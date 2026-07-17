import { Router } from 'express';
import { authMiddleware } from '../middlewares/authMiddleware.js';
import { chatController } from '../controllers/chatController.js';

const ragRouter = Router();

// Apply authentication to all RAG routes
ragRouter.use(authMiddleware);

/**
 * @swagger
 * /chat:
 *   post:
 *     summary: Chat with selected RAG agent (Confluence, Month-End Close, etc.)
 *     tags: [RAG]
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
 *               - agentType
 *             properties:
 *               prompt:
 *                 type: string
 *                 example: What is our authentication policy?
 *                 description: User question or prompt
 *               agentType:
 *                 type: string
 *                 enum: [confluence, month_end_close, github_activity, misc_mcp]
 *                 example: confluence
 *                 description: Agent to use for query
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
 *                     threadId:
 *                       type: string
 *                     processingTimeMs:
 *                       type: number
 *                     agentType:
 *                       type: string
 *       400:
 *         description: Invalid request
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Server error
 */
ragRouter.post('/', chatController.chat);

/**
 * @swagger
 * /chat/agents:
 *   get:
 *     summary: Get list of available RAG agents
 *     tags: [RAG]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: List of available agents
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
 *                     agents:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           type:
 *                             type: string
 *                           name:
 *                             type: string
 *                           description:
 *                             type: string
 *                           enabled:
 *                             type: boolean
 */
ragRouter.get('/agents', chatController.getAgents);

/**
 * @swagger
 * /chat/history/{threadId}:
 *   get:
 *     summary: Get conversation history for a thread
 *     tags: [RAG]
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
ragRouter.get('/history/:threadId', chatController.getHistory);

export default ragRouter;