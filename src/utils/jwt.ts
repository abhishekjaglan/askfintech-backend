import jwt from 'jsonwebtoken';
import { config } from './config.js';

export interface JwtPayload {
  userId: string;
  email: string;
  role: string;
}

export const generateToken = (userId: string, email: string, role: string): string => {
  return jwt.sign(
    { userId, email, role },
    config.jwt_secret as string,
    { expiresIn: '24h' }
  );
};

export const verifyToken = (token: string): JwtPayload => {
  return jwt.verify(token, config.jwt_secret as string) as unknown as JwtPayload;
};