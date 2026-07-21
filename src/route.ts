import { Router } from "express";
import { userRouter } from "./modules/user/userRoutes.js";
import { authRouter } from "./modules/auth/authRoutes.js";
import { chatRouter } from './modules/chat/chatRoutes.js';
import { conversationRouter } from './modules/conversation/conversationRoutes.js';
import { mjeAnalyticsRouter } from './modules/mje/mjeAnalyticsRoutes.js';
import { catmAnalyticsRouter } from './modules/catm/catmAnalyticsRoutes.js';
import { atrAnalyticsRouter } from './modules/atr/atrAnalyticsRoutes.js';
import { revProAnalyticsRouter } from './modules/revpro/revProAnalyticsRoutes.js';
import { dataLoadStatusRouter } from './modules/data-load/dataLoadStatusRoutes.js';
import { rbacRouter } from './modules/rbac/rbacRoutes.js';
import { accessRequestRouter } from './modules/rbac/accessRequestRoutes.js';
import { jiraIntakeRouter } from './modules/jiraIntake/jiraIntakeRoutes.js';
import { cronScheduleRouter } from './modules/scheduler/cronScheduleRoutes.js';
import { configRouter } from './modules/config/configRoutes.js';

const router = Router();

// Health check endpoint for Azure Web App and Docker
router.get('/health', (req, res) => {
    res.status(200).json({ 
        status: 'healthy', 
        timestamp: new Date().toISOString(),
        environment: process.env.NODE_ENV || 'development'
    });
});

router.use('/auth', authRouter);
router.use('/users', userRouter);
router.use('/chat', chatRouter);
router.use('/conversations', conversationRouter);
router.use('/mje', mjeAnalyticsRouter);
router.use('/catm', catmAnalyticsRouter);
router.use('/atr', atrAnalyticsRouter);
router.use('/revpro', revProAnalyticsRouter);
router.use('/data-load-status', dataLoadStatusRouter);
router.use('/rbac', rbacRouter);
router.use('/access-requests', accessRequestRouter);
router.use('/jira-intake', jiraIntakeRouter);
router.use('/scheduler', cronScheduleRouter);
router.use('/config', configRouter);

export default router;