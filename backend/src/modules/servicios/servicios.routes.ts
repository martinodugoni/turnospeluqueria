import { Router } from 'express';
import { asyncHandler } from '../../middlewares/async-handler.js';
import { listActiveServices } from './servicios.repository.js';

export const servicesRouter = Router();

servicesRouter.get('/', asyncHandler(async (_req, res) => {
  const services = await listActiveServices();
  res.json({ success: true, data: { servicios: services } });
}));
