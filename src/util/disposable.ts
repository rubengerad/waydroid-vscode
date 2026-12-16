/** Anything with a `dispose` method: VS Code disposables, emitters, our own classes. */
export interface DisposableLike {
  dispose(): unknown;
}

/** Disposes every item; one failing does not stop the rest. */
export function disposeAll(items: readonly DisposableLike[]): void {
  for (const item of items) {
    try {
      item.dispose();
    } catch (error) {
      console.error('Dispose failed', error);
    }
  }
}
