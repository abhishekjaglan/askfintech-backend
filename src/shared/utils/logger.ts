import { createLogger, format, transports } from "winston";
import fs from "node:fs";
import path from "node:path";
const { combine, timestamp, printf, colorize, simple, label } = format;

// Ensure logs directory exists (handles clean containers)
const logsDir = path.resolve(process.cwd(), "logs");
if (!fs.existsSync(logsDir)) {
    fs.mkdirSync(logsDir, { recursive: true });
}

const myFormat = printf(({ label, level, message, timestamp, ...rest }) => {
    const extra = Object.keys(rest).length ? ` ${JSON.stringify(rest)}` : '';
    return `${label} - ${timestamp} - ${level}: ${message}${extra}`;
});

const logLevel = (() => {
    const env = process.env.NODE_ENV || 'development';
    if (env === 'production') return 'error';
    if (env === 'test') return 'info';
    return 'debug'; // development
})();

export const logger = createLogger({
    level: logLevel,
    format: combine(
        colorize(),
        format.splat(),
        simple(),
        label({ label: 'rag-service' }),
        // timestamp({ format: 'HH:mm:ss'}),
        timestamp(),
        myFormat
    ),
    transports: [
        new transports.Console(),
        new transports.File({ filename: path.join(logsDir, 'combined.log') }),
        new transports.File({ filename: path.join(logsDir, 'error.log'), level: 'error' }),
    ],
    exceptionHandlers: [
        new transports.File({ filename: path.join(logsDir, 'exceptions.log') }),
    ],
    exitOnError: false,
});