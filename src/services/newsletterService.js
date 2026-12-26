'use strict';
/** Newsletter signups (storefront footer). */
const { getRepo } = require('../db');

async function subscribe(email) {
  const clean = String(email || '').trim().toLowerCase();
  await getRepo().addNewsletterSubscriber(clean);
  return { subscribed: true, email: clean };
}

module.exports = { subscribe };
