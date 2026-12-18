/** The pictures that HELIOS takes, in notes and for people. */
export const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
/**
 * Where a text points at a file of its galaxy: pictures/ and the name HELIOS gave it, as in ![](pictures/0123456789abcdef.png).
 * Any extension, so that every kind of file it keeps is found.
 */
export const FILE_REFERENCE = /pictures\/[0-9a-f]{16}\.[a-z0-9]{2,4}\b/g;
/** The largest file for a profile picture, in MB. */
export const PROFILE_PICTURE_MB = 25;
