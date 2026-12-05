const ScheduledJob = require('../models/ScheduledJob');
const Message = require('../models/Message');

const WEEKDAYS = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};

function resolveRunAt(day, time) {
  const timeMatch = /^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(time.trim());
  if (!timeMatch) {
    throw new Error('Invalid "time". Expected 24-hour format HH:mm or HH:mm:ss.');
  }

  const hours = Number(timeMatch[1]);
  const minutes = Number(timeMatch[2]);
  const seconds = timeMatch[3] ? Number(timeMatch[3]) : 0;

  const trimmedDay = day.trim();
  const lowerDay = trimmedDay.toLowerCase();

  if (Object.prototype.hasOwnProperty.call(WEEKDAYS, lowerDay)) {
    const now = new Date();
    const target = new Date(now);
    const diff = (WEEKDAYS[lowerDay] - now.getDay() + 7) % 7;
    target.setDate(now.getDate() + diff);
    target.setHours(hours, minutes, seconds, 0);
    if (target <= now) target.setDate(target.getDate() + 7);
    return target;
  }

  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmedDay);
  if (!dateMatch) {
    throw new Error('Invalid "day". Expected YYYY-MM-DD or weekday name (e.g., Monday).');
  }

  const target = new Date(
    Number(dateMatch[1]),
    Number(dateMatch[2]) - 1,
    Number(dateMatch[3]),
    hours,
    minutes,
    seconds,
    0
  );

  if (Number.isNaN(target.getTime()) || target <= new Date()) {
    throw new Error('Scheduled day and time must be in the future.');
  }

  return target;
}

async function enqueueScheduledMessage({ message, day, time }) {
  const runAt = resolveRunAt(day, time);
  const job = await ScheduledJob.create({
    message,
    scheduledDay: day,
    scheduledTime: time,
    runAt,
    status: 'PENDING',
  });
  return job;
}

async function claimAndProcessDueJobs() {
  const now = new Date();
  const staleLockCutoff = new Date(Date.now() - 60_000);

  await ScheduledJob.updateMany(
    { status: 'PROCESSING', lockedAt: { $lte: staleLockCutoff } },
    { $set: { status: 'PENDING', lockedAt: null } }
  );

  while (true) {
    const job = await ScheduledJob.findOneAndUpdate(
      { status: 'PENDING', runAt: { $lte: now } },
      { $set: { status: 'PROCESSING', lockedAt: new Date() } },
      { sort: { runAt: 1 }, new: true }
    );

    if (!job) break;

    try {
      await Message.updateOne(
        { scheduledJobId: job._id },
        {
          $setOnInsert: {
            message: job.message,
            scheduledDay: job.scheduledDay,
            scheduledTime: job.scheduledTime,
            scheduledJobId: job._id,
            insertedAt: new Date(),
          },
        },
        { upsert: true }
      );

      job.status = 'COMPLETED';
      job.lockedAt = null;
      await job.save();
      console.log(`[Scheduler PID ${process.pid}] Inserted scheduled message for job ${job._id}`);
    } catch (err) {
      job.status = 'FAILED';
      job.lastError = err.message;
      job.lockedAt = null;
      await job.save();
      console.error(`[Scheduler PID ${process.pid}] Job ${job._id} failed:`, err.message);
    }
  }
}

function startSchedulerPoller(intervalMs = 1000) {
  let running = false;

  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await claimAndProcessDueJobs();
    } catch (err) {
      console.error(`[Scheduler PID ${process.pid}] Poll error:`, err.message);
    } finally {
      running = false;
    }
  }, intervalMs);

  timer.unref();
  return () => clearInterval(timer);
}

module.exports = { enqueueScheduledMessage, startSchedulerPoller };
