// A display-only snapshot. Never use it to authorize requests or restore roles.
const KEY = 'premeyzel-profile-preview-v1';
const SESSION_KEY = 'premeyzel-account-v1';
const MAX_AGE = 30 * 24 * 60 * 60 * 1000;
const MAX_IMAGE = 320 * 1024;
let preview;
let generation = 0;
const validImage = (value) =>
  typeof value === 'string' &&
  value.length <= MAX_IMAGE &&
  /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
function sessionId() {
  try {
    const session = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    return session?.user?.id ? 'supabase:' + session.user.id : null;
  } catch {
    return null;
  }
}
export function clearProfilePreview() {
  generation++;
  preview = null;
  try {
    localStorage.removeItem(KEY);
  } catch {}
}
export function profilePreview() {
  if (preview === undefined) {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
      const params = new URL(location.href).searchParams;
      if (
        params.has('code') ||
        params.has('auth') ||
        !saved ||
        saved.id !== sessionId() ||
        typeof saved.name !== 'string' ||
        saved.name.length > 100 ||
        !Number.isFinite(saved.savedAt) ||
        Date.now() - saved.savedAt > MAX_AGE ||
        saved.savedAt > Date.now()
      ) {
        clearProfilePreview();
      } else {
        preview = {
          id: saved.id,
          name: saved.name,
          source: saved.source,
          photo: validImage(saved.photo) ? saved.photo : null,
          savedAt: saved.savedAt,
        };
      }
    } catch {
      clearProfilePreview();
    }
  }
  return preview;
}
function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(preview));
  } catch {}
}
export function rememberProfile(person) {
  if (!person) {
    clearProfilePreview();
    return;
  }
  const old = profilePreview();
  if (old?.id !== person.id || old?.source !== person.photo) generation++;
  preview = {
    id: person.id,
    name: person.name,
    source: person.photo || null,
    photo: validImage(person.photo)
      ? person.photo
      : old?.id === person.id && old.source === person.photo
        ? old.photo
        : null,
    savedAt: Date.now(),
  };
  persist();
}
export function cachedProfilePhoto(person) {
  const saved = profilePreview();
  return saved?.id === person?.id && saved.source === person?.photo ? saved.photo : null;
}
export async function rememberProfilePhoto(id, source, blob) {
  const current = profilePreview();
  const serial = generation;
  if (
    !current ||
    current.id !== id ||
    current.source !== source ||
    blob.type !== 'image/jpeg' ||
    blob.size > MAX_IMAGE * 0.75
  )
    return;
  const photo = await new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
  // Signing out, editing the photo or switching accounts invalidates this write.
  if (serial !== generation || !validImage(photo)) return;
  preview = { ...preview, photo };
  persist();
}

export function profileSessionMatches(id) {
  return sessionId() === id;
}
