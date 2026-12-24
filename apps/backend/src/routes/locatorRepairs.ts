import { CAPABILITIES } from '@playwright-reports/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { createLocatorRepair } from '../lib/locator-repair/index.js';
import {
  CreateLocatorRepairBodySchema,
  LocatorRepairDecisionSchema,
  LocatorRepairParamsSchema,
  LocatorRepairsQuerySchema,
} from '../lib/schemas/index.js';
import { locatorRepairsDb, testDb } from '../lib/service/db/index.js';
import { zodErrorResponse } from '../lib/validation/index.js';
import { withError } from '../lib/withError.js';
import { authorize } from './auth.js';

function notFound(reply: FastifyReply, error = 'Locator repair not found') {
  return reply.status(404).send({ success: false, error });
}

export async function registerLocatorRepairRoutes(fastify: FastifyInstance) {
  fastify.post(
    '/api/test/:testId/locator-repairs',
    { preHandler: authorize(CAPABILITIES.contentTests) },
    async (request, reply) => {
      const { testId } = request.params as { testId: string };
      const body = CreateLocatorRepairBodySchema.safeParse(request.body);
      if (!body.success) return reply.status(400).send(zodErrorResponse(body.error));

      const run = testDb.getRunByReportAndTest(body.data.reportId, testId);
      if (!run) return notFound(reply, 'No run found for this test and report');

      const { result, error } = await withError(createLocatorRepair(run));
      if (error || !result) {
        fastify.log.error(error);
        return reply.status(500).send({ success: false, error: 'Failed to analyze the failure' });
      }
      if (!result.repair) {
        const { reason, detail } = result;
        return reply.send({ success: true, data: null, reason, detail });
      }
      return reply.status(result.created ? 201 : 200).send({ success: true, data: result.repair });
    }
  );

  fastify.get(
    '/api/locator-repairs',
    { preHandler: authorize(CAPABILITIES.view) },
    async (request, reply) => {
      const query = LocatorRepairsQuerySchema.safeParse(request.query);
      if (!query.success) return reply.status(400).send(zodErrorResponse(query.error));
      const { repairs, total } = locatorRepairsDb.list(query.data);
      return reply.send({ success: true, data: repairs, total });
    }
  );

  fastify.get(
    '/api/locator-repairs/:id',
    { preHandler: authorize(CAPABILITIES.view) },
    async (request, reply) => {
      const params = LocatorRepairParamsSchema.safeParse(request.params);
      if (!params.success) return reply.status(400).send(zodErrorResponse(params.error));
      const repair = locatorRepairsDb.getById(params.data.id);
      return repair ? reply.send({ success: true, data: repair }) : notFound(reply);
    }
  );

  fastify.post(
    '/api/locator-repairs/:id/decision',
    { preHandler: authorize(CAPABILITIES.contentTests) },
    async (request, reply) => {
      // Approval is the human checkpoint, so automation holding an API key cannot give it.
      if (request.auth?.via === 'apikey') {
        return reply
          .status(403)
          .send({ success: false, error: 'Locator repairs must be reviewed by a signed-in user' });
      }
      const params = LocatorRepairParamsSchema.safeParse(request.params);
      if (!params.success) return reply.status(400).send(zodErrorResponse(params.error));
      const body = LocatorRepairDecisionSchema.safeParse(request.body);
      if (!body.success) return reply.status(400).send(zodErrorResponse(body.error));

      const { id } = params.data;
      const { decision, note } = body.data;
      const decidedBy = request.auth?.userId ?? null;
      const decided = locatorRepairsDb.decide(id, { decision, note, decidedBy });
      const repair = locatorRepairsDb.getById(id);
      if (!repair) return notFound(reply);
      if (!decided) {
        return reply
          .status(409)
          .send({ success: false, error: `This repair was already ${repair.status}` });
      }
      return reply.send({ success: true, data: repair });
    }
  );

  fastify.get(
    '/api/locator-repairs/:id/patch',
    { preHandler: authorize(CAPABILITIES.view) },
    async (request, reply) => {
      const params = LocatorRepairParamsSchema.safeParse(request.params);
      if (!params.success) return reply.status(400).send(zodErrorResponse(params.error));
      const repair = locatorRepairsDb.getById(params.data.id);
      if (!repair) return notFound(reply);
      if (repair.status !== 'approved') {
        return reply
          .status(409)
          .send({ success: false, error: 'Only approved repairs can be exported' });
      }
      if (repair.patch === null) return notFound(reply, 'This repair has no patch');
      return reply
        .header('Content-Type', 'text/x-diff; charset=utf-8')
        .header('Content-Disposition', `attachment; filename="locator-repair-${repair.id}.patch"`)
        .send(repair.patch);
    }
  );
}
