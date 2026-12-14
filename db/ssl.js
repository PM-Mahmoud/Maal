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

module.exports = { databaseSsl };
