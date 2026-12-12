import { startWorker } from "@folio/api/worker";

async function bootstrap() {
  const worker = await startWorker();
  // SIGTERM and SIGINT stop taking work and let running jobs finish.
  worker.enableShutdownHooks();
  console.log(`Worker running; health checks at http://127.0.0.1:${worker.healthPort()}`);
}

bootstrap().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Worker failed to start");
  process.exit(1);
});
