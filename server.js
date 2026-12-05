const cluster = require('cluster');
const pidusage = require('pidusage');
const env = require('./src/config/env');
const { connectDB, disconnectDB } = require('./src/config/db');
const app = require('./src/app');
const { startSchedulerPoller } = require('./src/services/schedulerService');

if (cluster.isPrimary) {
  let activeWorker = null;
  let isRollingRestart = false;
  let breachStreak = 0;

  console.log(`[Primary ${process.pid}] Starting supervisor (CPU threshold: ${env.CPU_THRESHOLD}%)`);

  function gracefulDrain(oldWorker) {
    if (!oldWorker || oldWorker.isDead()) return;
    oldWorker.send({ type: 'GRACEFUL_SHUTDOWN' });
    oldWorker.disconnect();
    setTimeout(() => {
      if (!oldWorker.isDead()) {
        console.warn(`[Primary] Force-killing unresponsive worker ${oldWorker.process.pid}`);
        oldWorker.kill('SIGKILL');
      }
    }, 8000).unref();
  }

  function spawnWorker(replacingWorker = null) {
    const nextWorker = cluster.fork();

    nextWorker.once('listening', () => {
      console.log(`[Primary] Worker ${nextWorker.process.pid} is live and accepting traffic`);
      activeWorker = nextWorker;
      breachStreak = 0;
      isRollingRestart = false;

      if (replacingWorker) {
        console.log(`[Primary] Draining overloaded worker ${replacingWorker.process.pid}`);
        gracefulDrain(replacingWorker);
      }
    });

    nextWorker.on('exit', (code, signal) => {
      console.log(`[Primary] Worker ${nextWorker.process.pid} exited (code=${code}, signal=${signal})`);
      if (activeWorker && activeWorker.id === nextWorker.id && !isRollingRestart) {
        activeWorker = null;
        spawnWorker();
      }
    });
  }

  spawnWorker();

  setInterval(async () => {
    if (!activeWorker || activeWorker.isDead() || isRollingRestart) return;

    try {
      const stats = await pidusage(activeWorker.process.pid);
      const cpu = Number(stats.cpu.toFixed(2));
      console.log(`[Watchdog] Worker ${activeWorker.process.pid} CPU: ${cpu}%`);

      if (cpu >= env.CPU_THRESHOLD) {
        breachStreak += 1;
        if (breachStreak >= env.CPU_BREACH_STREAK) {
          console.warn(
            `[Watchdog] Worker ${activeWorker.process.pid} sustained >=${env.CPU_THRESHOLD}% CPU (${cpu}%). Initiating zero-downtime restart...`
          );
          isRollingRestart = true;
          spawnWorker(activeWorker);
        }
      } else {
        breachStreak = 0;
      }
    } catch {
      // Worker exited between poll ticks; exit handler handles respawn
    }
  }, env.CPU_CHECK_INTERVAL_MS);

  const shutdownPrimary = () => {
    console.log('[Primary] Shutting down cluster...');
    for (const worker of Object.values(cluster.workers)) {
      gracefulDrain(worker);
    }
    setTimeout(() => process.exit(0), 2000).unref();
  };

  process.on('SIGINT', shutdownPrimary);
  process.on('SIGTERM', shutdownPrimary);
} else {
  let server;
  let stopPoller;

  async function bootWorker() {
    await connectDB();
    stopPoller = startSchedulerPoller(1000);

    server = app.listen(env.PORT, () => {
      console.log(`[Worker ${process.pid}] Listening on http://localhost:${env.PORT}`);
    });
  }

  async function shutdownWorker() {
    if (stopPoller) stopPoller();
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await disconnectDB();
    process.exit(0);
  }

  process.on('message', (msg) => {
    if (msg && msg.type === 'GRACEFUL_SHUTDOWN') {
      shutdownWorker();
    }
  });

  process.on('SIGTERM', shutdownWorker);
  process.on('SIGINT', shutdownWorker);

  bootWorker().catch((err) => {
    console.error(`[Worker ${process.pid}] Boot failed:`, err.message);
    process.exit(1);
  });
}
