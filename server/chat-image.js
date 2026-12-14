'use strict';
const MAX_IMAGE_TEXT = 56000;
function isChatImage(text) {
  if (typeof text !== 'string' || text.length > MAX_IMAGE_TEXT || !/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(text)) return false;
  const bytes = Buffer.from(text.slice('data:image/webp;base64,'.length), 'base64');
  return bytes.length >= 20 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP' && bytes.readUInt32LE(4) + 8 === bytes.length;
}
module.exports = { isChatImage };
