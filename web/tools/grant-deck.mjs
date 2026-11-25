// Assign a deck and its missing copies through the running server's local admin API.
// DATA_DIR must point to that server's data folder when it uses a non-default directory.
import { adminCall } from './admin-call.mjs';
import { decodeDeck } from '../src/data/deck-code.js';
import { deckErrors } from '../src/data/index.js';

const [account, code, name] = process.argv.slice(2);

try {
  if (!account || !code || !name) throw new Error('Usage: node tools/grant-deck.mjs <account> <deck-code> "<deck name>" [--port <port>]');
  const deck = decodeDeck(code);
  const errors = deckErrors(deck.archetype, deck.cards);
  if (errors.length) throw new Error(errors.join(' '));
  const res = await adminCall('grantdeck', { account, name, ...deck });
  if (!res) throw new Error('Could not reach the local admin API. Check DATA_DIR and the server port.');
  if (!res.body?.ok) throw new Error(res.body?.reason ?? `Server returned HTTP ${res.status}.`);
  const result = res.body;
  console.log(`Assigned ${result.deck.name} (${result.deck.cards.length} cards) to ${result.account}. Added ${result.copiesAdded} missing card copies.`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
