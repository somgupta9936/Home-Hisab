import { evaluatePinAttempt, verifyPin } from './policy.js';

const SECRET_TABLE = 'member-login-secrets';
const MAX_CONFLICT_RETRIES = 4;

function isTransactionConflict(error) {
  return Number(error?.code || error?.response?.code) === 409 ||
    /transaction conflict|row.*changed|conflict/i.test(String(error?.message || ''));
}

/**
 * Persist PIN counters with optimistic transaction conflict detection.
 * Every retry rereads the secret so concurrent attempts cannot overwrite a
 * newer counter using stale state. Only conflict errors are retried.
 */
export async function commitPinAttempt({
  tables, databaseId, secretId, pin, now = () => Date.now(),
  maxRetries = MAX_CONFLICT_RETRIES,
}) {
  for (let retry = 0; retry < maxRetries; retry += 1) {
    const secret = await tables.getRow({
      databaseId, tableId: SECRET_TABLE, rowId: secretId,
    });
    const pinMatches = verifyPin(pin, secret.pin_hash);
    const attempt = evaluatePinAttempt(secret, pinMatches, now());
    if (!attempt.data) return attempt;

    const transaction = await tables.createTransaction();
    let committed = false;
    try {
      await tables.updateRow({
        databaseId, tableId: SECRET_TABLE, rowId: secretId,
        data: attempt.data,
        transactionId: transaction.$id,
      });
      await tables.updateTransaction({
        transactionId: transaction.$id,
        commit: true,
      });
      committed = true;
      return attempt;
    } catch (error) {
      if (!committed) {
        try {
          await tables.updateTransaction({
            transactionId: transaction.$id,
            rollback: true,
          });
        } catch {
          // Preserve the original error; expired/failed transactions are inert.
        }
      }
      if (!isTransactionConflict(error) || retry === maxRetries - 1) throw error;
    }
  }
  throw new Error('PIN attempt could not be committed safely.');
}
