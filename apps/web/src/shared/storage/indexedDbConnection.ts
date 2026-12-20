/** Share a single opening attempt. Reconnect on the next request, never replay a transaction. */
export function createIndexedDbConnection(
  open: () => Promise<IDBDatabase>,
): () => Promise<IDBDatabase> {
  let connection: Promise<IDBDatabase> | undefined;
  return () => {
    if (connection) return connection;
    const invalidate = () => {
      if (connection === opening) connection = undefined;
    };
    const opening = open().then((db) => {
      db.onclose = invalidate;
      db.onversionchange = () => {
        db.close();
        invalidate();
      };
      return db;
    });
    connection = opening;
    void opening.catch(invalidate);
    return opening;
  };
}
