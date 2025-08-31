const axios = require('axios');

async function sendJobWebhook(event, jobType, jobData, extra = {}) {
  try {
    await axios.post('https://tiakalo.org/api/webhook', {
      event,
      jobType,
      jobData,
      ...extra,
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    // Log but don't crash the job
    console.error(`[Webhook] Failed to send event '${event}' for jobType '${jobType}':`, err.message);
  }
}

module.exports = { sendJobWebhook };
