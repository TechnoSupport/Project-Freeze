let tail: Promise<void> = Promise.resolve();

// The current hardware adapters are short-lived Python processes. Serialize all
// I2C transactions so PN532 command sequences cannot be interleaved with an
// INA260 read or PCA9685 write on the shared Pi bus.
export async function withI2cLock<T>(operation: () => Promise<T>): Promise<T> {
  const previous = tail;
  let release = (): void => {};
  tail = new Promise<void>(resolve => { release = resolve; });
  await previous;
  try {
    return await operation();
  } finally {
    release();
  }
}
