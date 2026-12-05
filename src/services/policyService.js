const User = require('../models/User');
const Policy = require('../models/Policy');

require('../models/LOB');
require('../models/Carrier');
require('../models/Agent');
require('../models/Account');

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function searchPoliciesByUsername({ username, mode = 'contains', page = 1, limit = 20 }) {
  const skip = (page - 1) * limit;

  let userQuery;
  if (mode === 'exact') {
    // Hits the case-insensitive collation index on firstName
    userQuery = User.find({ firstName: username }).collation({ locale: 'en', strength: 2 });
  } else if (mode === 'prefix') {
    userQuery = User.find({ firstName: { $regex: `^${escapeRegex(username)}`, $options: 'i' } });
  } else {
    // Handles both first-word and last-word searches against full names like "Lura Lucca"
    userQuery = User.find({ firstName: { $regex: escapeRegex(username), $options: 'i' } });
  }

  const matchedUsers = await userQuery.select('_id').lean();
  if (matchedUsers.length === 0) {
    return { total: 0, page, limit, totalPages: 0, data: [] };
  }

  const userIds = matchedUsers.map((u) => u._id);

  const [total, policies] = await Promise.all([
    Policy.countDocuments({ userId: { $in: userIds } }),
    Policy.find({ userId: { $in: userIds } })
      .sort({ policyStartDate: -1 })
      .skip(skip)
      .limit(limit)
      .populate('userId', 'firstName dob address city phoneNumber state zipCode email gender userType')
      .populate('policyCategoryId', 'categoryName')
      .populate('companyId', 'companyName')
      .populate('agentId', 'agentName')
      .populate('accountId', 'accountName accountType')
      .lean(),
  ]);

  return {
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
    data: policies,
  };
}

async function getAggregatedPoliciesByUser({ page = 1, limit = 20 }) {
  const skip = (page - 1) * limit;

  const [result] = await User.aggregate([
    {
      $facet: {
        metadata: [{ $count: 'totalUsers' }],
        data: [
          { $sort: { firstName: 1, _id: 1 } },
          { $skip: skip },
          { $limit: limit },
          {
            $lookup: {
              from: 'policies',
              localField: '_id',
              foreignField: 'userId',
              as: 'policies',
              pipeline: [
                {
                  $lookup: {
                    from: 'lobs',
                    localField: 'policyCategoryId',
                    foreignField: '_id',
                    as: 'lob',
                  },
                },
                {
                  $lookup: {
                    from: 'carriers',
                    localField: 'companyId',
                    foreignField: '_id',
                    as: 'carrier',
                  },
                },
                {
                  $lookup: {
                    from: 'agents',
                    localField: 'agentId',
                    foreignField: '_id',
                    as: 'agent',
                  },
                },
                {
                  $lookup: {
                    from: 'accounts',
                    localField: 'accountId',
                    foreignField: '_id',
                    as: 'account',
                  },
                },
                {
                  $project: {
                    policyNumber: 1,
                    policyStartDate: 1,
                    policyEndDate: 1,
                    policyMode: 1,
                    policyType: 1,
                    premiumAmount: 1,
                    producer: 1,
                    csr: 1,
                    categoryName: { $arrayElemAt: ['$lob.categoryName', 0] },
                    companyName: { $arrayElemAt: ['$carrier.companyName', 0] },
                    agentName: { $arrayElemAt: ['$agent.agentName', 0] },
                    accountName: { $arrayElemAt: ['$account.accountName', 0] },
                    accountType: { $arrayElemAt: ['$account.accountType', 0] },
                  },
                },
              ],
            },
          },
          {
            $project: {
              firstName: 1,
              dob: 1,
              email: 1,
              phoneNumber: 1,
              city: 1,
              state: 1,
              zipCode: 1,
              gender: 1,
              userType: 1,
              totalPolicies: { $size: '$policies' },
              totalPremium: { $sum: '$policies.premiumAmount' },
              policies: 1,
            },
          },
        ],
      },
    },
  ]).allowDiskUse(true);

  const totalUsers = result?.metadata?.[0]?.totalUsers || 0;

  return {
    totalUsers,
    page,
    limit,
    totalPages: Math.ceil(totalUsers / limit),
    data: result?.data || [],
  };
}

module.exports = { searchPoliciesByUsername, getAggregatedPoliciesByUser };
