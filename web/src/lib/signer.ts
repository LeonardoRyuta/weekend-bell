// Who signs transactions. The app uses Freighter; the Node e2e test uses a Keypair.
import { Keypair, TransactionBuilder } from '@stellar/stellar-sdk';

export interface Signer {
  /** Returns the address that will sign (asks the wallet for access if needed). */
  connect(networkPassphrase: string): Promise<string>;
  /** Signs a transaction envelope (base64 XDR) and returns the signed envelope. */
  sign(txXdr: string, networkPassphrase: string, address: string): Promise<string>;
}

/** Default signer: the Freighter browser extension. Loaded lazily so Node never imports it. */
export class FreighterSigner implements Signer {
  async connect(networkPassphrase: string): Promise<string> {
    const freighter = await import('@stellar/freighter-api');
    const conn = await freighter.isConnected();
    if (!conn.isConnected) throw new Error('Freighter is not installed. Get it at freighter.app, then switch it to Testnet.');
    const access = await freighter.requestAccess();
    if (access.error) throw new Error(access.error.message ?? 'Freighter refused access.');
    const net = await freighter.getNetworkDetails();
    if (!net.error && net.networkPassphrase && net.networkPassphrase !== networkPassphrase) {
      throw new Error('Freighter is on the wrong network. Switch it to Testnet and connect again.');
    }
    return access.address;
  }

  async sign(txXdr: string, networkPassphrase: string, address: string): Promise<string> {
    const freighter = await import('@stellar/freighter-api');
    const signed = await freighter.signTransaction(txXdr, { networkPassphrase, address });
    if (signed.error) throw new Error(signed.error.message ?? 'Signing was cancelled in Freighter.');
    return signed.signedTxXdr;
  }
}

/** For tests and scripts only: signs with a local keypair. Never used by the web app. */
export class KeypairSigner implements Signer {
  constructor(private readonly kp: Keypair) {}

  async connect(): Promise<string> {
    return this.kp.publicKey();
  }

  async sign(txXdr: string, networkPassphrase: string, address: string): Promise<string> {
    if (address !== this.kp.publicKey()) throw new Error(`KeypairSigner holds ${this.kp.publicKey()}, not ${address}`);
    const tx = TransactionBuilder.fromXDR(txXdr, networkPassphrase);
    tx.sign(this.kp);
    return tx.toXDR();
  }
}
