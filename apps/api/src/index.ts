/** Production entry point. It never imports development authentication or fixtures. */
import { createWorker } from './app';
import { assertProductionSafe, productionDeps, type Env } from './env';
const worker = createWorker(productionDeps, { production: true });
export default {
  fetch: worker.fetch,
  async scheduled(event: ScheduledController, env: Env) { assertProductionSafe(env); await worker.scheduled(event.scheduledTime, env); },
} satisfies ExportedHandler<Env>;
