'use strict';

const multer = require('multer');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024,
    files: 1,
    fields: 2, // signed_on and witnessed
    parts: 3,
    fieldSize: 64, // Date and confirmation, with room for surrounding whitespace.
    fieldNestingDepth: 0, // Both fields are flat; reject bracket paths before append-field.
  },
}).single('file');

module.exports = function signedUpload(req, res, next) {
  upload(req, res, (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'Choose a file up to 10 MB.' });
      return res.status(400).json({ error: 'Invalid signed document upload.' });
    }
    next(err);
  });
};
