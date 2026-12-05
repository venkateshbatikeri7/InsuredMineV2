const { enqueueScheduledMessage } = require('../services/schedulerService');
const { AppError } = require('../middleware/errorHandler');

exports.scheduleMessage = async (req, res, next) => {
  try {
    const job = await enqueueScheduledMessage(req.body);
    return res.status(202).json({
      message: 'Message scheduled durably for database insertion.',
      jobId: job._id,
      scheduledFor: job.runAt.toISOString(),
    });
  } catch (err) {
    return next(new AppError(400, err.message));
  }
};
