// The daily board lives on Solana. A signed score is one transaction from the player's own wallet:
// a Memo with the result, plus a zero-lamport self-transfer that carries the board's address as a
// read-only key, so every score can be listed with one getSignaturesForAddress call. No server.

export const RPC = 'https://solana-rpc.publicnode.com';
export const BOARD = 'GH6ZYLcfB8r3dxBa8dyLtq6v8cnyfw3j6XB5TBM86Rv7'; // an address with no keypair, used only as a tag
const MEMO = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const WEB3 = 'https://cdn.jsdelivr.net/npm/@solana/web3.js@1.98.0/+esm';

let web3;
const loadWeb3 = () => (web3 ||= import(WEB3));

export async function rpc(method, params) {
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(j.error.message || 'Solana RPC error');
  return j.result;
}

export const memoText = (day, score, grid) => `Day One #${day} ${score}/5 ${grid}`;
const MEMO_RE = /Day One #(\d+) ([0-5])\/5 ((?:🟩|🟥){5})/u;

export function wallet() {
  const w = globalThis;
  return w.phantom?.solana || w.solflare || w.backpack || w.solana || null;
}

export async function buildTx(owner, text) {
  const { Transaction, TransactionInstruction, SystemProgram, PublicKey } = await loadWeb3();
  const payer = new PublicKey(owner);
  const { value } = await rpc('getLatestBlockhash', [{ commitment: 'confirmed' }]);
  const tx = new Transaction({ feePayer: payer, blockhash: value.blockhash, lastValidBlockHeight: value.lastValidBlockHeight });
  const tag = SystemProgram.transfer({ fromPubkey: payer, toPubkey: payer, lamports: 0 });
  tag.keys.push({ pubkey: new PublicKey(BOARD), isSigner: false, isWritable: false });
  tx.add(tag);
  tx.add(new TransactionInstruction({ programId: new PublicKey(MEMO), keys: [{ pubkey: payer, isSigner: true, isWritable: false }], data: new TextEncoder().encode(text) }));
  return tx;
}

// Returns the transaction signature once Solana has confirmed it.
export async function signScore(text) {
  const p = wallet();
  if (!p) throw new Error('No Solana wallet found in this browser. Install Phantom, Solflare or Backpack to sign.');
  const res = await p.connect();
  const owner = (res?.publicKey || p.publicKey).toString();
  const tx = await buildTx(owner, text);
  let sig;
  if (p.signAndSendTransaction) {
    const out = await p.signAndSendTransaction(tx);
    sig = out?.signature || out;
  } else {
    const signed = await p.signTransaction(tx);
    const b64 = btoa(String.fromCharCode(...signed.serialize()));
    sig = await rpc('sendTransaction', [b64, { encoding: 'base64' }]);
  }
  for (let i = 0; i < 30; i++) {
    const st = (await rpc('getSignatureStatuses', [[sig]])).value[0];
    if (st?.err) throw new Error('Solana rejected the transaction.');
    if (st?.confirmationStatus === 'confirmed' || st?.confirmationStatus === 'finalized') return { sig, owner };
    await new Promise((r) => setTimeout(r, 1000));
  }
  return { sig, owner };
}

// Every signed score for one puzzle, newest first, read straight from Solana.
export async function readBoard(day) {
  const list = await rpc('getSignaturesForAddress', [BOARD, { limit: 1000, commitment: 'confirmed' }]);
  return list.filter((x) => !x.err && x.memo).map((x) => {
    const m = x.memo.match(MEMO_RE);
    return m && Number(m[1]) === day ? { sig: x.signature, score: Number(m[2]), grid: m[3], time: x.blockTime } : null;
  }).filter(Boolean);
}
