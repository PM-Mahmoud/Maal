'use strict';
// Apple's public root certificate, which every App Store signature leads back
// to (services/app-store.js). It is public, not a secret, and valid until 30
// April 2039. The fingerprint is the one Apple publishes for "Apple Root CA -
// G3" at https://support.apple.com/126047; a file that doesn't match it is refused.
const fs = require('fs');
const path = require('path');
const { X509Certificate } = require('crypto');

const FILE = path.join(__dirname, 'AppleRootCA-G3.pem');
const SHA256 = '63:34:3A:BF:B8:9A:6A:03:EB:B5:7E:9B:3F:5F:A7:BE:7C:4F:5C:75:6F:30:17:B3:A8:C4:88:C3:65:3E:91:79';

let roots;
function certificates() {
  if (!roots) {
    const cert = new X509Certificate(fs.readFileSync(FILE));
    if (cert.fingerprint256 !== SHA256) throw new Error('The Apple root certificate file is not the one Apple publishes');
    roots = [cert.raw];
  }
  return roots;
}

module.exports = { certificates, SHA256 };
