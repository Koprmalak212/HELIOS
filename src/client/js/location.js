import { tr } from '../../shared/i18n.js';
const PROBLEMS = {
  1: tr`Location access is blocked. Allow it in your browser, or fill in the coordinates yourself.`,
  2: tr`Your location could not be determined. Fill in the coordinates yourself.`,
  3: tr`Finding your location took too long. Try again, or fill in the coordinates yourself.`,
};

/** Two decimals is about a kilometre: plenty for sunrise, and no more than needs storing. */
export function findLocation() {
  return new Promise((resolve, reject) => {
    if (!isSecureContext || !navigator.geolocation) {
      reject(new Error(tr`Browsers only share your location over https or on localhost. Fill in the coordinates yourself.`));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ lat: Number(coords.latitude.toFixed(2)), lon: Number(coords.longitude.toFixed(2)) }),
      (error) => reject(new Error(PROBLEMS[error.code] ?? PROBLEMS[2])),
      { timeout: 15_000, maximumAge: 600_000 },
    );
  });
}
