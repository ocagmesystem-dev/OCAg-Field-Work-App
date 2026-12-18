import type { IncomingMessage, ServerResponse } from 'http';
import { createApp } from '../server.js';

let appPromise: ReturnType<typeof createApp> | null = null;

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  appPromise ??= createApp();
  const { app } = await appPromise;
  app(req as never, res as never);
}
