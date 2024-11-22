const basicAuth = require('express-basic-auth');

const dashboardAuth = basicAuth({
    users: { 'admin': process.env.DASHBOARD_PASSWORD || 'admin' },
    challenge: true
});

module.exports = { dashboardAuth };
