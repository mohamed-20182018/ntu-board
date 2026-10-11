/* Vercel entry point. vercel.json sends every /api/v1/* request here. All the logic is in backend/app.js. */
const { handler } = require('../backend/app');

module.exports = (req, res) => handler(req, res);
