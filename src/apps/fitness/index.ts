import { Hono } from 'hono';
import { createFitnessApp } from '../../../apps/fitness/functions/app';
import type { Env } from '../../env';

/** Fitness is mounted directly in the unified Worker; it is not proxied. */
const fitnessRuntime = createFitnessApp();
export const fitnessApp = new Hono<{ Bindings: Env }>();

fitnessApp.all('*', (c) => fitnessRuntime.fetch(c.req.raw, c.env, c.executionCtx));
