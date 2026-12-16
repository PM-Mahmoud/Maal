const { defaults } = require('pg');
const { parse } = require('pg-connection-string');

function databaseSsl(connectionString) {
  try {
    const hostname = new URL(connectionString).hostname;
    if (['localhost', '127.0.0.1', '::1'].includes(hostname)) return false;
    // Local Docker Compose talks to its own Postgres container over the
    // private network (host "db"). Never honoured in production.
    if (process.env.DATABASE_SSL === 'disable' && process.env.NODE_ENV !== 'production') return false;
    if (process.env.DATABASE_SSL_INSECURE === 'true') {
      return { rejectUnauthorized: false };
    }
    return process.env.DATABASE_CA_CERT
      ? { rejectUnauthorized: true, ca: process.env.DATABASE_CA_CERT }
      : { rejectUnauthorized: true };
  } catch {
    return { rejectUnauthorized: true };
  }
}

function migrationPoolOptions(connectionString, env = process.env, warn = console.warn) {
  const parsed = connectionString ? parse(connectionString) : {};
  const host = parsed.host || env.PGHOST || defaults.host;
  const local = ['localhost', '127.0.0.1', '::1'].includes(host) || host.startsWith('/');
  const localDocker = host === 'db' && env.NODE_ENV !== 'production' && env.DATABASE_SSL === 'disable';
  // Forward only the options pg reads from a URL. Passing the URL again would
  // let pg replace the enforced TLS settings with the URL's parsed settings.
  const options = { host };
  for (const key of [
    'user', 'password', 'database', 'port', 'options', 'sslnegotiation',
    'client_encoding', 'replication', 'application_name', 'fallback_application_name',
    'statement_timeout', 'lock_timeout', 'idle_in_transaction_session_timeout', 'query_timeout',
  ]) {
    if (parsed[key] !== undefined) options[key] = parsed[key];
  }
  const ssl = parsed.ssl;
  if (local || localDocker) return { ...options, ssl };

  // A hosted connection string often carries a setting that turns certificate
  // checks off (sslmode=no-verify or disable, ssl=0, or uselibpqcompat=true
  // with sslmode=require). Refusing to run on one stopped every deploy, so the
  // setting is ignored instead: a remote migration always verifies the
  // server's certificate, whatever the URL asks for.
  const insecure = ssl !== undefined && ssl !== true &&
      (!ssl || typeof ssl !== 'object' || ssl.rejectUnauthorized === false || ssl.checkServerIdentity);
  if (insecure) {
    warn('Migration URL asks for unverified or no TLS; ignoring that and connecting with verified TLS.');
  }
  options.ssl = {
    ...(env.DATABASE_CA_CERT ? { ca: env.DATABASE_CA_CERT } : {}),
    ...(insecure || ssl === true ? {} : ssl),
    rejectUnauthorized: true,
  };
  return options;
}

module.exports = { databaseSsl, migrationPoolOptions };
