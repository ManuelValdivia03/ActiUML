let databaseRequest;

function openDatabase() {
  databaseRequest ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('actiuml', 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore('drafts', { keyPath: ['userId', 'diagramId', 'writerId'] });
      store.createIndex('userId', 'userId');
      store.createIndex('document', ['userId', 'diagramId']);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch(error => {
    databaseRequest = undefined;
    throw error;
  });
  return databaseRequest;
}

async function transaction(mode, run) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = database.transaction('drafts', mode);
    const request = run(tx.objectStore('drafts'));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
  });
}

export const listDocumentDrafts = (userId, diagramId) => transaction('readonly', store => store.index('document').getAll([userId, diagramId]));
export const saveDraft = draft => transaction('readwrite', store => store.put(draft));
export const deleteDraft = ({ userId, diagramId, writerId, savedAt }) => transaction('readwrite', store => {
  const key = [userId, diagramId, writerId];
  if (savedAt === undefined) return store.delete(key);
  const existing = store.get(key);
  existing.onsuccess = () => {
    if (existing.result?.savedAt === savedAt) store.delete(key);
  };
  return existing;
});
export const listDrafts = userId => transaction('readonly', store => store.index('userId').getAll(userId));
