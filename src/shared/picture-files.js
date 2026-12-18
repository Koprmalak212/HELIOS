/** The pictures that HELIOS takes, in notes and for people. */
export const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
/** The largest file for a profile picture, in MB. */
export const PROFILE_PICTURE_MB = 25;

// The files of a galaxy: pictures, and other files in notes, kept together in its folder and in the table `pictures`.
// Each is named after its hash with what it is: 0123456789abcdef.png. A text points at one as pictures/<that name>.

/** Pictures, by the end of their name. HELIOS makes each one again: see src/server/pictures.js. */
export const PICTURE_KINDS = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
/** The other files that notes can hold. They are kept as they are. */
export const FILE_KINDS = {
  pdf: 'application/pdf',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
export const KIND_TYPES = { ...PICTURE_KINDS, ...FILE_KINDS };
export const AUDIO_KINDS = ['mp3', 'm4a', 'ogg', 'wav'];
/** What the page calls each kind. */
export const KIND_NAMES = {
  pdf: 'PDF', mp3: 'MP3', m4a: 'M4A', ogg: 'Ogg', wav: 'WAV', docx: 'Word', xlsx: 'Excel', pptx: 'PowerPoint',
};

const KINDS = Object.keys(KIND_TYPES).join('|');
/** A name that HELIOS gave a file of a galaxy. */
export const STORED_NAME = new RegExp(`^[0-9a-f]{16}\\.(?:${KINDS})$`);
/** The kind of such a name, or null. */
export const kindOfName = (name) => (STORED_NAME.test(name) ? name.slice(name.lastIndexOf('.') + 1) : null);
/** Where a text points at one: pictures/<name>. */
export const FILE_PATH = new RegExp(`^pictures\\/([0-9a-f]{16}\\.(?:${KINDS}))$`);
/** Every place in a text that points at one, with the name in the first group. */
export const FILE_PATHS = new RegExp(`pictures\\/([0-9a-f]{16}\\.(?:${KINDS}))`, 'g');
/**
 * The same, with any extension, so that find and replace leaves alone whatever looks like one, also a kind that may come
 * later.
 */
export const FILE_REFERENCE = /pictures\/[0-9a-f]{16}\.[a-z0-9]{2,4}\b/g;

/** The largest picture, in MB, and the largest other file. */
export const PICTURE_MB = 5;
export const FILE_MB = 20;

/** Files on a device that can be such a file, by their name: what they are is checked when they arrive. */
export const DEVICE_FILE = /\.(png|jpe?g|gif|webp|pdf|mp3|m4a|ogg|oga|opus|wav|docx|xlsx|pptx)$/i;
/** Of those, the ones that are not pictures. */
export const DEVICE_OTHER_FILE = /\.(pdf|mp3|m4a|ogg|oga|opus|wav|docx|xlsx|pptx)$/i;
/** What a file input in a note takes. */
export const ACCEPTED = [...PICTURE_TYPES, '.pdf', '.mp3', '.m4a', '.ogg', '.oga', '.opus', '.wav', '.docx', '.xlsx', '.pptx'].join(',');
