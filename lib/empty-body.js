'use strict';

/**
 * Start every request with an empty `req.body`.
 *
 * Express 5 leaves `req.body` undefined when a request has no body, or one of
 * a type no parser reads; Express 4 gave `{}`. Handlers read `req.body.x`
 * directly, so without this an empty POST would end in a 500 instead of the
 * handler's own 400. The body parsers replace the value when there is a body.
 * Mount it before any parser or route.
 */
function emptyBody(req, _res, next) {
  req.body = {};
  next();
}

module.exports = { emptyBody };
