let pending = Promise.resolve();

export function runFolderOperation<T>(action: () => Promise<T>): Promise<T> {
  const operation = pending.then(action);
  pending = operation.then(() => {}, () => {});
  return operation;
}
