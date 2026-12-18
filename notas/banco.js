// A transação só termina depois que o navegador confirma a gravação.
let opening;
function database() {
  return opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('rastro.notas', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('dados');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function transact(key, change) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('dados', change ? 'readwrite' : 'readonly');
    const store = tx.objectStore('dados');
    const request = store.get(key);
    let result;
    request.onsuccess = () => {
      try {
        result = request.result;
        if (change) store.put(change(result), key);
      } catch (error) {
        tx.abort();
        reject(error);
      }
    };
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error);
  });
}
