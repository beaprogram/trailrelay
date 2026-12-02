export const surfaces = ['Boardwalk', 'Gravel', 'Paved', 'Soil'];
export const severities = ['Routine', 'Needs attention', 'Unsafe'];
export const maxPhotoBytes = 2 * 1024 * 1024;
export const validId = value => typeof value === 'string' &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);

export function cleanObservation(value) {
  if (!value || typeof value !== 'object') throw new Error('An observation is required.');
  const { title, details, surface, severity, photo = null } = value;
  if (typeof title !== 'string' || title.trim().length < 3 || title.trim().length > 100) {
    throw new Error('Enter a title between 3 and 100 characters.');
  }
  if (typeof details !== 'string' || details.trim().length > 2000) {
    throw new Error('Keep notes within 2,000 characters.');
  }
  if (!surfaces.includes(surface) || !severities.includes(severity)) {
    throw new Error('Choose a surface and severity.');
  }
  if (photo && (typeof photo !== 'string' || photo.length > Math.ceil(maxPhotoBytes / 3) * 4 ||
    !/^\/9j\/[a-zA-Z0-9+/]+={0,2}$/.test(photo) || photo.length % 4 !== 0)) {
    throw new Error('Choose a JPEG photo of at most 2 MiB.');
  }
  return { title: title.trim(), details: details.trim(), surface, severity, photo: photo || null };
}
