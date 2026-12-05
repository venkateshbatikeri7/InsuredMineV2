const policyService = require('../services/policyService');

exports.searchByUsername = async (req, res, next) => {
  try {
    const result = await policyService.searchPoliciesByUsername(req.query);
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
};

exports.aggregateByUser = async (req, res, next) => {
  try {
    const result = await policyService.getAggregatedPoliciesByUser(req.query);
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
};
