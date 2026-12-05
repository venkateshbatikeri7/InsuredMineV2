class AppError extends Error {
  constructor(statusCode, message, details = null) {
    super(message);
    this.statusCode = statusCode;
    this.details = details;
  }
}

function errorHandler(err, _req, res, _next) {
  const statusCode = err.statusCode || (err.name === 'MulterError' ? 400 : 500);
  const response = {
    error: err.message || 'Internal Server Error',
  };
  if (err.details) response.details = err.details;
  return res.status(statusCode).json(response);
}

module.exports = { AppError, errorHandler };
