import { Router } from "express";
import userRouter from "./routes/userRoutes.js";
import authRouter from "./routes/authRoutes.js";
import ragRouter from './routes/ragRoutes.js';
import conversationRouter from './routes/conversationRoutes.js';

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
router.use('/chat', ragRouter);
router.use('/conversations', conversationRouter);

export default router;