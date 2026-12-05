const { Worker } = require('worker_threads');

class BoundedWorkerPool {
  constructor(workerScriptPath, maxConcurrency = 2) {
    this.workerScriptPath = workerScriptPath;
    this.maxConcurrency = maxConcurrency;
    this.activeCount = 0;
    this.queue = [];
  }

  run(workerData) {
    return new Promise((resolve, reject) => {
      this.queue.push({ workerData, resolve, reject });
      this._drain();
    });
  }

  _drain() {
    while (this.activeCount < this.maxConcurrency && this.queue.length > 0) {
      const task = this.queue.shift();
      this.activeCount += 1;
      this._execute(task);
    }
  }

  _execute({ workerData, resolve, reject }) {
    const worker = new Worker(this.workerScriptPath, { workerData });
    let settled = false;

    const finalize = (fn, payload) => {
      if (settled) return;
      settled = true;
      this.activeCount -= 1;
      fn(payload);
      this._drain();
    };

    worker.on('message', (result) => {
      if (result && result.success) {
        finalize(resolve, result.summary);
      } else {
        finalize(reject, new Error(result?.error || 'Worker ingestion failed'));
      }
    });

    worker.on('error', (err) => finalize(reject, err));

    worker.on('exit', (code) => {
      if (!settled) {
        finalize(
          reject,
          new Error(
            code !== 0
              ? `Worker exited unexpectedly with code ${code}`
              : 'Worker exited without returning a result'
          )
        );
      }
    });
  }
}

module.exports = BoundedWorkerPool;
