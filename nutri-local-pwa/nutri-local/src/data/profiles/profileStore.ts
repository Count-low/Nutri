import { newId } from '../../domain/ids.ts';

const REGISTRY_NAME = 'nutrilocal_profiles';
const REGISTRY_VERSION = 1;
const STORE = 'profiles';
const PBKDF2_ITERATIONS = 600_000;

export interface LocalProfile {
  id: string;
  name: string;
  databaseName: string;
  createdAt: string;
}

interface StoredProfile extends LocalProfile {
  salt: string;
  pinHash: string;
  failedAttempts: number;
  lockedUntil: number;
}

function openRegistry(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(REGISTRY_NAME, REGISTRY_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) {
        const store = request.result.createObjectStore(STORE, { keyPath: 'id' });
        store.createIndex('by_created', 'createdAt');
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Impossible d’ouvrir les profils locaux.'));
  });
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Erreur de stockage des profils.'));
  });
}

async function readProfile<T>(id: string, operation: (profile: StoredProfile | undefined) => T): Promise<T> {
  const db = await openRegistry();
  try {
    const tx = db.transaction(STORE, 'readonly');
    const value = await requestResult(tx.objectStore(STORE).get(id)) as StoredProfile | undefined;
    return operation(value);
  } finally {
    db.close();
  }
}

async function writeProfile(id: string, update: (profile: StoredProfile) => StoredProfile): Promise<void> {
  const db = await openRegistry();
  try {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    const current = await requestResult(store.get(id)) as StoredProfile | undefined;
    if (!current) throw new Error('Ce profil n’existe plus sur cet appareil.');
    store.put(update(current));
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('Impossible d’enregistrer le profil.'));
      tx.onerror = () => reject(tx.error ?? new Error('Erreur du registre des profils.'));
    });
  } finally {
    db.close();
  }
}

function toPublic(profile: StoredProfile): LocalProfile {
  return { id: profile.id, name: profile.name, databaseName: profile.databaseName, createdAt: profile.createdAt };
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2})+$/i.test(hex)) throw new Error('Registre PIN invalide.');
  return Uint8Array.from(hex.match(/.{2}/g) ?? [], (v) => Number.parseInt(v, 16));
}

async function derivePinHash(pin: string, salt: Uint8Array): Promise<string> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const saltBuffer = new ArrayBuffer(salt.byteLength);
  new Uint8Array(saltBuffer).set(salt);
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: saltBuffer, iterations: PBKDF2_ITERATIONS },
    material,
    256,
  );
  return bytesToHex(new Uint8Array(derived));
}

function sameHash(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function listProfiles(): Promise<LocalProfile[]> {
  const db = await openRegistry();
  try {
    const tx = db.transaction(STORE, 'readonly');
    const rows = await requestResult(tx.objectStore(STORE).getAll()) as StoredProfile[];
    return rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(toPublic);
  } finally {
    db.close();
  }
}

export async function createLocalProfile(nameInput: string, pin: string): Promise<LocalProfile> {
  const name = nameInput.trim();
  if (name.length < 2 || name.length > 32) throw new Error('Le nom doit contenir entre 2 et 32 caractères.');
  if (!/^\d{6}$/.test(pin)) throw new Error('Choisis un PIN de 6 chiffres.');
  const id = newId();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  // La dérivation coûteuse est faite AVANT la transaction IndexedDB : celle-ci reste active uniquement pour ses requêtes.
  const pinHash = await derivePinHash(pin, salt);
  const db = await openRegistry();
  try {
    return await new Promise<LocalProfile>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      let created: LocalProfile | null = null;
      const all = store.getAll();
      all.onsuccess = () => {
        const existing = all.result as StoredProfile[];
        if (existing.some((p) => p.name.trim().toLocaleLowerCase('fr') === name.toLocaleLowerCase('fr'))) {
          try { tx.abort(); } catch {}
          reject(new Error('Un profil porte déjà ce nom sur cet appareil.'));
          return;
        }
        // Le premier profil conserve la base Nutri-Local existante : aucune donnée historique n'est déplacée ni supprimée.
        const databaseName = existing.length === 0 ? 'nutrilocal' : `nutrilocal_profile_${id.replace(/-/g, '')}`;
        const profile: StoredProfile = {
          id, name, databaseName, createdAt: new Date().toISOString(),
          salt: bytesToHex(salt), pinHash, failedAttempts: 0, lockedUntil: 0,
        };
        created = toPublic(profile);
        store.add(profile);
      };
      all.onerror = () => { try { tx.abort(); } catch {} reject(all.error ?? new Error('Lecture des profils impossible.')); };
      tx.oncomplete = () => { if (created) resolve(created); else reject(new Error('La création du profil n’a pas abouti.')); };
      tx.onabort = () => reject(tx.error ?? new Error('Impossible de créer le profil.'));
      tx.onerror = () => reject(tx.error ?? new Error('Erreur lors de la création du profil.'));
    });
  } finally {
    db.close();
  }
}

export async function verifyProfilePin(id: string, pin: string): Promise<LocalProfile> {
  const profile = await readProfile(id, (value) => value);
  if (!profile) throw new Error('Profil introuvable sur cet appareil.');
  const now = Date.now();
  if (profile.lockedUntil > now) {
    const seconds = Math.ceil((profile.lockedUntil - now) / 1000);
    throw new Error(`Trop de tentatives. Réessaie dans ${seconds} seconde(s).`);
  }
  if (!/^\d{6}$/.test(pin)) throw new Error('Le PIN doit contenir 6 chiffres.');
  const expected = await derivePinHash(pin, hexToBytes(profile.salt));
  if (!sameHash(expected, profile.pinHash)) {
    const attempts = profile.failedAttempts + 1;
    const lockedUntil = attempts >= 5 ? now + 30_000 : 0;
    await writeProfile(id, (current) => ({ ...current, failedAttempts: lockedUntil ? 0 : attempts, lockedUntil }));
    if (lockedUntil) throw new Error('5 essais incorrects. Profil verrouillé pendant 30 secondes.');
    throw new Error(`PIN incorrect. ${5 - attempts} tentative(s) avant le verrouillage temporaire.`);
  }
  await writeProfile(id, (current) => ({ ...current, failedAttempts: 0, lockedUntil: 0 }));
  return toPublic(profile);
}

export async function renameLocalProfile(id: string, nameInput: string): Promise<void> {
  const name = nameInput.trim();
  if (name.length < 2 || name.length > 32) throw new Error('Le nom doit contenir entre 2 et 32 caractères.');
  const profiles = await listProfiles();
  if (profiles.some((p) => p.id !== id && p.name.toLocaleLowerCase('fr') === name.toLocaleLowerCase('fr'))) {
    throw new Error('Un profil porte déjà ce nom sur cet appareil.');
  }
  await writeProfile(id, (current) => ({ ...current, name }));
}
