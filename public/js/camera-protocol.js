// The same bounded binary envelope is used by the browser and the room relay.
(function (scope) {
  const MAX_CHUNK = 48 * 1024;
  const encode = new TextEncoder(), decode = new TextDecoder('utf-8', { fatal: true });
  const validSession = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{16,40}$/.test(value);
  function pack(header, bytes) {
    bytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const json = encode.encode(JSON.stringify(header));
    if (json.length > 256 || !bytes.length || bytes.length > MAX_CHUNK) throw Error('Invalid camera packet size');
    const packet = new Uint8Array(2 + json.length + bytes.length);
    new DataView(packet.buffer).setUint16(0, json.length);
    packet.set(json, 2); packet.set(bytes, 2 + json.length);
    return packet;
  }
  function unpack(data) {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    if (bytes.byteLength < 4 || bytes.byteLength > MAX_CHUNK + 258) return null;
    try {
      const size = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(0);
      if (!size || size > 256 || size + 2 >= bytes.length || bytes.length - size - 2 > MAX_CHUNK) return null;
      const header = JSON.parse(decode.decode(bytes.subarray(2, 2 + size)));
      if (!header || !validSession(header.session) || !Number.isSafeInteger(header.seq) || header.seq < 0) return null;
      return { header, bytes: bytes.subarray(2 + size) };
    } catch { return null; }
  }
  const api = { pack, unpack, validSession, MAX_CHUNK };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else scope.WpCameraProtocol = api;
})(globalThis);
