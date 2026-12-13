'use strict';

function developmentDatabase(env) {
  if (!env.EXAMIO_DEV_DATABASE_URL || env.DATABASE_URL !== env.EXAMIO_DEV_DATABASE_URL)
    throw Error('Development database reference mismatch');
  const url = new URL(env.EXAMIO_DEV_DATABASE_URL);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
      !url.hostname.endsWith('.railway.internal') || url.search || url.hash)
    throw Error('Development requires private Railway PostgreSQL');
  if (env.SUPABASE_URL?.replace(/\/$/, '') !== 'https://manrnfqgtarscisbkyna.supabase.co')
    throw Error('Development authentication project mismatch');
  return {connectionString: env.EXAMIO_DEV_DATABASE_URL, application_name:'examio-development'};
}
module.exports = { developmentDatabase };
