import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';

// The live connection of a galaxy. Text frames are JSON about people and the tree. Binary frames belong
// to a document: the star's id, then one of these, then its bytes.
export const ASK = 0; // "this is what I have", as a Yjs state vector
export const ANSWER = 1; // what the other side was missing
export const CHANGE = 2; // a new edit

/** Reasons to end a connection. The browser does not reconnect after these. */
export const SIGNED_OUT = 4401;
export const NOT_IN_CREW = 4403;

export function frame(starId, type, bytes) {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, starId);
  encoding.writeVarUint(encoder, type);
  encoding.writeVarUint8Array(encoder, bytes);
  return encoding.toUint8Array(encoder);
}

export function readFrame(data) {
  const decoder = decoding.createDecoder(new Uint8Array(data));
  return { starId: decoding.readVarUint(decoder), type: decoding.readVarUint(decoder), bytes: decoding.readVarUint8Array(decoder) };
}
