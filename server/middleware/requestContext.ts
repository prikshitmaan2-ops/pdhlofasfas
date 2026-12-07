import { NextFunction, Request, Response } from 'express';
import { incrementRateCounter, isRedisEnabled, sanitizeWorkspaceId } from '../storage.js';

declare module 'express-serve-static-core' {
  interface Request {
    workspaceId?: string;
  }
}

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  const first = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  const raw = (first || req.ip || 'unknown').split(',')[0].trim();
  return raw.replace(/[^a-zA-Z0-9.:_-]/g, '').slice(0, 64) || 'unknown';
}

export function getWorkspaceId(req: Request): string {
  if (req.workspaceId) return req.workspaceId;
  const headerVal = req.headers['x-workspace-id'];
  const raw = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  const ws = sanitizeWorkspaceId(raw);
  req.workspaceId = ws;
  return ws;
}

export function attachWorkspace(req: Request, _res: Response, next: NextFunction) {
  getWorkspaceId(req);
  next();
}

const memoryBuckets = new Map<string, { count: number; expiresAt: number }>();

async function hitBucket(key: string, windowSeconds: number): Promise<number> {
  if (isRedisEnabled()) {
    try {
      return await incrementRateCounter(key, windowSeconds);
    } catch {
      // Fallback to in-memory counter if Redis rate limit call fails transiently
    }
  }

  const now = Date.now();
  const current = memoryBuckets.get(key);
  if (!current || current.expiresAt <= now) {
    if (memoryBuckets.size > 5000) {
      for (const [k, v] of memoryBuckets.entries()) {
        if (v.expiresAt <= now) memoryBuckets.delete(k);
      }
    }
    memoryBuckets.set(key, { count: 1, expiresAt: now + windowSeconds * 1000 });
    return 1;
  }
  current.count += 1;
  return current.count;
}

interface RateLimitOptions {
  bucket: string;
  maxRequests: number;
  windowSeconds: number;
  keyBy?: 'ip' | 'workspace_and_ip';
  message?: string;
}

export function rateLimit({
  bucket,
  maxRequests,
  windowSeconds,
  keyBy = 'workspace_and_ip',
  message = 'Too many requests right now. Please wait a moment and try again.',
}: RateLimitOptions) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const ip = getClientIp(req);
    const ws = getWorkspaceId(req);
    const identifier = keyBy === 'ip' ? ip : `${ws}:${ip}`;
    const windowSlot = Math.floor(Date.now() / (windowSeconds * 1000));
    const key = `studycopilot:rl:${bucket}:${identifier}:${windowSlot}`;

    const count = await hitBucket(key, windowSeconds);
    res.setHeader('X-RateLimit-Limit', String(maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, maxRequests - count)));

    if (count > maxRequests) {
      const retryAfter = Math.max(1, windowSeconds - (Math.floor(Date.now() / 1000) % windowSeconds));
      res.setHeader('Retry-After', String(retryAfter));
      res.status(429).json({
        error: `${message} (Retry in ${retryAfter}s)`,
      });
      return;
    }

    next();
  };
}
